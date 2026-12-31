import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handleApi } from "../src/api";
import type { Env } from "../src/config";
import { handleIngest } from "../src/ingest";
import { dayMetrics, retention } from "../src/metrics";
import { closeOrphans } from "../src/sessions";
import { batch, D, DAY0, GAME, H } from "./helpers";

// D1's free plan allows 5 million rows read and 100 000 rows written per day.

/** Same env, but adds up the rows D1 says it read and wrote. */
function counted() {
  const used = { read: 0, written: 0 };
  const add = (r: D1Result) => { used.read += r.meta.rows_read ?? 0; used.written += r.meta.rows_written ?? 0; return r; };
  const raw = Symbol();
  const wrap = (s: D1PreparedStatement): any => ({
    [raw]: s,
    bind: (...b: unknown[]) => wrap(s.bind(...b)),
    all: async () => add(await s.all()),
    run: async () => add(await s.run()),
    first: async () => add(await s.all()).results[0] ?? null,
  });
  const DB = {
    prepare: (sql: string) => wrap(env.DB.prepare(sql)),
    batch: async (xs: any[]) => (await env.DB.batch(xs.map((x) => x[raw]))).map(add),
  };
  return { used, env: { ...env, DB } as unknown as Env };
}

/** `n` new players per day over `days` days, one session each, all finished. */
async function fill(n: number, days: number) {
  const stmts: D1PreparedStatement[] = [];
  for (let d = 0; d < days; d++) {
    const day = new Date((DAY0 - d * D) * 1000).toISOString().slice(0, 10);
    stmts.push(
      env.DB.prepare(`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ?1)
        INSERT INTO players (game_id, user_hash, first_day) SELECT ?2, ?3 || '-' || i, ?3 FROM c`).bind(n, GAME, day),
      env.DB.prepare(`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ?1)
        INSERT INTO sessions (id, game_id, user_hash, server_id, start_ts, end_ts, last_seen_ts, is_new)
        SELECT ?3 || '-' || i, ?2, ?3 || '-' || i, 's' || (i % 9), ?4 + i, ?4 + i + 600, ?4 + i + 600, 1 FROM c`).bind(n, GAME, day, DAY0 - d * D),
    );
  }
  await env.DB.batch(stmts);
}

async function send(e: Env, events: Record<string, unknown>[]) {
  const res = await handleIngest(new Request("https://pouls.test/ingest", {
    method: "POST", headers: { "x-game-key": "test-key" }, body: JSON.stringify(batch(events)),
  }), e);
  expect(res.status).toBe(204);
}

describe("D1 budget", () => {
  it("retention reads grow with the day's players, not with players × sessions", async () => {
    await fill(400, 10);
    const c = counted();
    await retention(c.env, GAME, "2026-12-09", 1);
    expect(c.used.read).toBeLessThan(400 * 6);
  });

  it("a day's metrics do not read the whole history", async () => {
    await fill(200, 20);
    const c = counted();
    await dayMetrics(c.env, GAME, "2026-12-10", undefined, DAY0 + D);
    expect(c.used.read).toBeLessThan(200 * 16);
  });

  it("closing orphans only reads open sessions", async () => {
    await fill(300, 5);
    const c = counted();
    await closeOrphans(c.env, DAY0 + D);
    expect(c.used.read).toBeLessThan(20);
  });

  it("an hour of heartbeats costs few writes", async () => {
    await send(env, [1, 2, 3, 4, 5].map((u) => ({ t: "start", u, ts: DAY0, new: true })));
    const c = counted();
    for (let m = 1; m <= 60; m++) await send(c.env, [{ t: "hb", ts: DAY0 + m * 60, players: 5 }]);
    expect(c.used.written).toBeLessThanOrEqual(5 * 20 + 1);
  });

  it("a replayed batch writes nothing", async () => {
    const events = [{ t: "start", u: 1, ts: DAY0 + H, new: true, country: "FR" }, { t: "device", u: 1, device: "phone" }, { t: "hb", ts: DAY0 + H + 60, players: 1 }];
    await send(env, events);
    const c = counted();
    await send(c.env, events);
    expect(c.used.written).toBe(0);
  });

  it("opening the dashboard stays cheap", async () => {
    await fill(500, 30);
    const open = async (path: string) => {
      const c = counted();
      const res = await handleApi(new Request(`https://pouls.test/api${path}game=${GAME}&now=${DAY0 + 14 * H}`), c.env);
      expect(res.status).toBe(200);
      return c.used.read;
    };
    await open("/summary?view=yesterday&"); // fills the daily cache
    const yesterday = await open("/summary?view=yesterday&");
    const today = await open("/summary?view=today&");
    const live = await open("/live?");
    console.log("rows read", { yesterday, today, live });
    expect(yesterday).toBeLessThan(200);
    expect(today).toBeLessThan(500 * 20);
    expect(live).toBeLessThan(10);
  });

  it("one player's session costs a fixed, small number of writes", async () => {
    const c = counted();
    await send(c.env, [{ t: "start", u: 1, ts: DAY0, new: true, country: "FR" }, { t: "device", u: 1, device: "phone" }]);
    await send(c.env, [{ t: "end", u: 1, ts: DAY0 + 300 }]);
    console.log("rows written per session", c.used.written);
    expect(c.used.written).toBeLessThanOrEqual(16);
  });
});

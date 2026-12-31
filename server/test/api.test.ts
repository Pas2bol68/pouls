import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { closeOrphans } from "../src/sessions";
import { batch, D, DAY0, H, ingest, play, rows } from "./helpers";

async function login(password = "pw") {
  return SELF.fetch("https://pouls.test/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
}
async function api(path: string, init: RequestInit = {}) {
  const res = await login();
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  return SELF.fetch(`https://pouls.test${path}`, { ...init, headers: { ...(init.headers ?? {}), cookie } });
}
const NOW = DAY0 + D + 14 * H; // Dec 11, 14:00 UTC
const q = `game=my-game&now=${NOW}`;

async function seedRoblox() {
  const stmts = [
    ["2026-12-09", "d1", 0.5], ["2026-12-10", "d1", 0.4], ["2026-12-09", "ptr", 0.031], ["2026-12-10", "ptr", 0.026],
  ].map(([day, m, v]) => env.DB.prepare("INSERT INTO roblox_daily VALUES ('my-game', ?, ?, ?, 'Valid', 1)").bind(day, m, v));
  for (const day of ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]) {
    for (const m of ["playtime", "d1", "d7", "conversion", "arppu", "ptr"]) {
      stmts.push(env.DB.prepare("INSERT INTO roblox_benchmarks VALUES ('my-game', ?, ?, 50, 0.1, 'Simulation')").bind(day, m));
      stmts.push(env.DB.prepare("INSERT INTO roblox_benchmarks VALUES ('my-game', ?, ?, 90, 0.3, 'Simulation')").bind(day, m));
    }
  }
  await env.DB.batch(stmts);
}

describe("api", () => {
  it("api requires login", async () => {
    const res = await SELF.fetch(`https://pouls.test/api/summary?${q}`);
    expect(res.status).toBe(401);
  });

  it("wrong password is rejected", async () => {
    expect((await login("nope")).status).toBe(401);
    const ok = await login();
    expect(ok.status).toBe(204);
    expect(ok.headers.get("set-cookie")).toMatch(/pouls_session=.+HttpOnly.+Secure.+SameSite=Strict/);
  });

  it("summary returns six cards in order", async () => {
    await play(1, DAY0 + H, 10, true);
    const body = await (await api(`/api/summary?${q}&period=day&view=yesterday`)).json<any>();
    expect(body.cards.map((c: any) => c.metric)).toEqual(["playtime", "d1", "d7", "conversion", "arppu", "ptr"]);
    expect(body.view.day).toBe("2026-12-10");
    expect(body.live.dauYesterday).toBe(1);
  });

  it("ptr card uses roblox value with asOf", async () => {
    await seedRoblox();
    const body = await (await api(`/api/summary?${q}&period=day&view=yesterday`)).json<any>();
    const ptr = body.cards.find((c: any) => c.metric === "ptr");
    expect(ptr).toMatchObject({ value: 0.026, asOf: "2026-12-10", badge: "below" });
    expect(ptr.delta).toBeCloseTo(-0.5);
  });

  it("own value never replaced by roblox value", async () => {
    await seedRoblox(); // Roblox says d1 = 40 % on Dec 10
    for (const u of [1, 2, 3, 4]) await play(u, DAY0 - D + H, 5, true);
    await play(1, DAY0 + H, 5); // ours: 25 %
    const body = await (await api(`/api/summary?${q}&period=day&view=yesterday`)).json<any>();
    expect(body.cards.find((c: any) => c.metric === "d1").value).toBe(0.25);
    const detail = await (await api(`/api/metric?${q}&metric=d1&period=day&view=yesterday`)).json<any>();
    expect(detail.yesterday.value).toBe(0.25);
    expect(detail.robloxCheck).toEqual({ day: "2026-12-10", value: 0.4 });
    expect(detail.daily.find((d: any) => d.day === "2026-12-10")).toMatchObject({ value: 0.25, roblox: 0.4, p50: 0.1, p90: 0.3 });
    expect(await rows("SELECT value FROM roblox_daily WHERE metric = 'd1' AND day = '2026-12-10'")).toEqual([{ value: 0.4 }]);
  });

  it("badge thresholds", async () => {
    await seedRoblox(); // p50 0.1, p90 0.3 for every metric
    for (const u of [1, 2, 3, 4]) await play(u, DAY0 - D + H, 5, true);
    await play(1, DAY0 + H, 5); // d1 = 0.25 → above
    const body = await (await api(`/api/summary?${q}&period=day&view=yesterday`)).json<any>();
    const d1 = body.cards.find((c: any) => c.metric === "d1");
    expect(d1.badge).toBe("above");
    expect(d1.bench).toEqual({ p50: 0.1, p90: 0.3 });
    expect(body.benchRange).toEqual({ from: "2026-12-04", to: "2026-12-10", genre: "Simulation" });
    expect(body.cards.find((c: any) => c.metric === "playtime").badge).toBe("top10"); // 5 min ≥ 0.3
  });

  it("metric detail lists the grids and version markers", async () => {
    await play(1, DAY0 - 3 * D, 5, true, { version: 100 });
    await play(1, DAY0 - D, 5, false, { version: 101 });
    const body = await (await api(`/api/metric?${q}&metric=d1&period=day&view=yesterday`)).json<any>();
    expect(body.grids).toEqual(["retention", "version"]);
    expect(body.markers).toEqual([{ n: 1, day: "2026-12-09", version: 101 }]);
    expect(body.daily).toHaveLength(30);
    expect(body.today.cutoffHour).toBe(14);
  });

  it("live counts players in a session on servers that still answer", async () => {
    await ingest(batch([{ t: "start", u: 1, ts: NOW - 600 }, { t: "start", u: 2, ts: NOW - 60 }, { t: "hb", ts: NOW - 30, players: 2 }]));
    await play(3, NOW - 900, 5);
    await ingest(batch([{ t: "start", u: 4, ts: NOW - 2000 }, { t: "hb", ts: NOW - 900, players: 1 }], { server: "srv-3" }));
    expect(await (await api(`/api/live?${q}`)).json()).toEqual({ online: 2 });
  });

  it("notes report orphan sessions and dropped events", async () => {
    await ingest(batch([{ t: "start", u: 1, ts: NOW - 2 * H, new: true }, { t: "hb", ts: NOW - H, players: 1 }]));
    await closeOrphans(env, NOW);
    await ingest(batch([], { dropped: 5, sent: NOW }));
    const body = await (await api(`/api/summary?${q}&period=day&view=today`)).json<any>();
    expect(body.notes.join(" | ")).toMatch(/1 session/);
    expect(body.notes.join(" | ")).toMatch(/5 événements/);
    expect(body.notes.join(" | ")).toMatch(/Journée en cours/);
  });

  it("delete player removes all rows", async () => {
    await play(77, DAY0 + H, 5, true);
    await ingest(batch([{ t: "buy", u: 77, ts: DAY0 + H, kind: "pass", item: 1, robux: 99, id: "z" }]));
    await play(78, DAY0 + H, 5, true);
    const res = await api("/api/player?game=my-game&userId=77", { method: "DELETE" });
    expect(await res.json()).toEqual({ deleted: 3 });
    expect(await rows("SELECT COUNT(*) AS n FROM players")).toEqual([{ n: 1 }]);
    expect(await rows("SELECT COUNT(*) AS n FROM purchases")).toEqual([{ n: 0 }]);
  });

  it("grid route returns a grid", async () => {
    await play(1, DAY0 + H, 5, true);
    const g = await (await api(`/api/grid?${q}&kind=survival`)).json<any>();
    expect(g.columns).toHaveLength(6);
  });

  it("warns when Roblox figures stop updating", async () => {
    await env.DB.prepare("INSERT INTO roblox_daily VALUES ('my-game', '2026-12-08', 'd1', 0.1, 'Valid', ?)").bind(NOW - 2 * D).run();
    const stale = (await (await api(`/api/summary?${q}&period=day&view=yesterday`)).json()) as { notes: string[] };
    expect(stale.notes.some((n) => n.includes("plus mis à jour"))).toBe(true);
    await env.DB.prepare("UPDATE roblox_daily SET fetched_at = ?").bind(NOW - 6 * H).run();
    const fresh = (await (await api(`/api/summary?${q}&period=day&view=yesterday`)).json()) as { notes: string[] };
    expect(fresh.notes.some((n) => n.includes("plus mis à jour"))).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { batch, DAY0, ingest, rows } from "./helpers";

describe("ingest", () => {
  it("rejects a wrong game key", async () => {
    const res = await ingest(batch([{ t: "start", u: 123, ts: DAY0 + 100, new: true, country: "FR" }]), "nope");
    expect(res.status).toBe(401);
    expect(await rows("SELECT * FROM sessions")).toHaveLength(0);
  });

  it("rejects an invalid body", async () => {
    const res = await ingest({ game: "my-game" });
    expect(res.status).toBe(400);
  });

  it("start then end creates one closed session", async () => {
    const res = await ingest(batch([
      { t: "start", u: 123, ts: DAY0 + 100, new: true, country: "FR" },
      { t: "end", u: 123, ts: DAY0 + 1000 },
    ]));
    expect(res.status).toBe(204);
    const s = await rows<{ start_ts: number; end_ts: number; user_hash: string; country: string; is_new: number; place_version: number }>("SELECT * FROM sessions");
    expect(s).toHaveLength(1);
    expect(s[0].end_ts - s[0].start_ts).toBe(900);
    expect(s[0].user_hash).not.toBe("123");
    expect(s[0].user_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(s[0].country).toBe("FR");
    expect(s[0].is_new).toBe(1);
    expect(s[0].place_version).toBe(100);
  });

  it("new player gets first_day once", async () => {
    await ingest(batch([{ t: "start", u: 5, ts: DAY0 + 100, new: true }]));
    await ingest(batch([{ t: "start", u: 5, ts: DAY0 + 86400 + 100, new: false }]));
    const p = await rows<{ first_day: string }>("SELECT first_day FROM players");
    expect(p).toEqual([{ first_day: "2026-12-10" }]);
  });

  it("returning player without profile date has no first_day", async () => {
    await ingest(batch([{ t: "start", u: 6, ts: DAY0 + 100, new: false }]));
    const p = await rows<{ first_day: string | null }>("SELECT first_day FROM players");
    expect(p).toEqual([{ first_day: null }]);
  });

  it("device event updates session and player", async () => {
    await ingest(batch([
      { t: "start", u: 7, ts: DAY0 + 100, new: true },
      { t: "device", u: 7, device: "phone" },
    ]));
    expect(await rows("SELECT device FROM sessions")).toEqual([{ device: "phone" }]);
    expect(await rows("SELECT device FROM players")).toEqual([{ device: "phone" }]);
  });

  it("ignores an unknown device value", async () => {
    await ingest(batch([
      { t: "start", u: 7, ts: DAY0 + 100, new: true },
      { t: "device", u: 7, device: "toaster" },
    ]));
    expect(await rows("SELECT device FROM sessions")).toEqual([{ device: "unknown" }]);
  });

  it("heartbeat refreshes last_seen_ts of open sessions on that server and records the version", async () => {
    await ingest(batch([{ t: "start", u: 8, ts: DAY0 + 100, new: true }]));
    await ingest(batch([{ t: "hb", ts: DAY0 + 160, players: 3 }], { version: 101 }));
    await ingest(batch([{ t: "hb", ts: DAY0 + 170, players: 9 }], { server: "srv-2" }));
    expect(await rows("SELECT last_seen_ts FROM sessions")).toEqual([{ last_seen_ts: DAY0 + 160 }]);
    expect(await rows("SELECT COUNT(*) AS n FROM heartbeats")).toEqual([{ n: 2 }]);
    expect(await rows("SELECT place_version FROM versions ORDER BY place_version")).toEqual([{ place_version: 100 }, { place_version: 101 }]);
  });

  it("ingest is idempotent on replay", async () => {
    const body = batch([
      { t: "start", u: 9, ts: DAY0 + 100, new: true },
      { t: "buy", u: 9, ts: DAY0 + 200, kind: "product", item: 3301, robux: 49, id: "p-1" },
      { t: "end", u: 9, ts: DAY0 + 300 },
    ]);
    await ingest(body);
    await ingest(body);
    expect(await rows("SELECT COUNT(*) AS n FROM sessions")).toEqual([{ n: 1 }]);
    expect(await rows("SELECT robux FROM purchases")).toEqual([{ robux: 49 }]);
    expect(await rows("SELECT end_ts FROM sessions")).toEqual([{ end_ts: DAY0 + 300 }]);
  });

  it("counts dropped events per day", async () => {
    await ingest(batch([], { dropped: 3 }));
    expect(await rows("SELECT day, dropped FROM ingest_stats")).toEqual([{ day: "2026-12-10", dropped: 3 }]);
  });
});

import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { compare, dayMetrics, periodMetrics, retention } from "../src/metrics";
import { buy, D, DAY0, H, play } from "./helpers";

const DEC10 = "2026-12-10";
const DEC11 = "2026-12-11";

describe("dayMetrics", () => {
  it("playtime per DAU", async () => {
    await play(1, DAY0 + H, 30);
    await play(2, DAY0 + 2 * H, 10);
    const m = await dayMetrics(env, "my-game", DEC10, undefined, DAY0 + 2 * D);
    expect(m.playtime).toBe(20);
    expect(m.dau).toBe(2);
  });

  it("d1 uses previous day cohort", async () => {
    for (const u of [1, 2, 3, 4]) await play(u, DAY0 + H, 5, true);
    await play(1, DAY0 + D + H, 5);
    await play(9, DAY0 + D + H, 5); // not in the cohort
    const m = await dayMetrics(env, "my-game", DEC11, undefined, DAY0 + 3 * D);
    expect(m.d1).toBe(0.25);
    expect(await retention(env, "my-game", DEC10, 1)).toEqual({ cohort: 4, returned: 1, rate: 0.25 });
  });

  it("today compares at same hour", async () => {
    await play(1, DAY0 + H, 5, true);
    await play(2, DAY0 + H, 5, true);
    await play(1, DAY0 + D + 15 * H, 5);
    const cutoff = DAY0 + D + 14 * H;
    expect((await retention(env, "my-game", DEC10, 1, cutoff)).returned).toBe(0);
    expect((await retention(env, "my-game", DEC10, 1)).returned).toBe(1);
  });

  it("returns null when cohort or payers are empty", async () => {
    await play(1, DAY0 + H, 10);
    const m = await dayMetrics(env, "my-game", DEC10, undefined, DAY0 + 2 * D);
    expect(m.d1).toBeNull();
    expect(m.d7).toBeNull();
    expect(m.arppu).toBeNull();
    expect(m.conversion).toBe(0);
    const empty = await dayMetrics(env, "my-game", "2026-12-01", undefined, DAY0 + 2 * D);
    expect(empty).toEqual({ playtime: null, d1: null, d7: null, conversion: null, arppu: null, dau: 0 });
  });

  it("conversion and arppu", async () => {
    await play(1, DAY0 + H, 10);
    await play(2, DAY0 + H, 10);
    await buy(1, DAY0 + H + 60, 49, "a");
    await buy(1, DAY0 + H + 120, 51, "b");
    const m = await dayMetrics(env, "my-game", DEC10, undefined, DAY0 + 2 * D);
    expect(m.conversion).toBe(0.5);
    expect(m.arppu).toBe(100);
  });

  it("counts minutes of a session still running at now", async () => {
    await play(1, DAY0 + H, 0); // closed, 0 min, not active
    const { ingest, batch } = await import("./helpers");
    await ingest(batch([{ t: "start", u: 2, ts: DAY0 + 2 * H, new: false }, { t: "hb", ts: DAY0 + 2 * H + 1700, players: 1 }]));
    const m = await dayMetrics(env, "my-game", DEC10, DAY0 + 2 * H + 1800, DAY0 + 2 * H + 1800);
    expect(m.dau).toBe(1);
    expect(m.playtime).toBe(30);
  });
});

describe("compare", () => {
  it("delta in points for rates, relative for minutes", () => {
    expect(compare(0.25, 0.2, "pt")).toBeCloseTo(5);
    expect(compare(20, 16, "rel")).toBeCloseTo(25);
    expect(compare(1, null, "pt")).toBeNull();
    expect(compare(5, 0, "rel")).toBeNull();
  });
});

describe("periodMetrics", () => {
  it("7d averages finished days only", async () => {
    for (let i = 1; i <= 7; i++) await play(1, DAY0 - i * D + H, 10);
    await play(1, DAY0 + H, 100); // today, excluded
    const list = await periodMetrics(env, "my-game", "7d", "yesterday", DAY0 + 12 * H);
    const pt = list.find((m) => m.metric === "playtime")!;
    expect(pt.value).toBe(10);
    expect(pt.delta).toBeNull();
    expect(pt.deltaKind).toBe("rel");
  });

  it("today view compares with yesterday at the same hour", async () => {
    await play(1, DAY0 + 10 * H, 30); // yesterday 10:00, 30 min
    await play(1, DAY0 + 15 * H, 60); // yesterday 15:00, after the cutoff
    await play(1, DAY0 + D + 9 * H, 45); // today 09:00
    const list = await periodMetrics(env, "my-game", "day", "today", DAY0 + D + 14 * H);
    const pt = list.find((m) => m.metric === "playtime")!;
    expect(pt.value).toBe(45);
    expect(pt.delta).toBeCloseTo(50); // 45 vs 30
    expect(list.map((m) => m.metric)).toEqual(["playtime", "d1", "d7", "conversion", "arppu", "dau"]);
  });

  it("yesterday view compares with the day before", async () => {
    await play(1, DAY0 - D + H, 20);
    await play(1, DAY0 + H, 30);
    const list = await periodMetrics(env, "my-game", "day", "yesterday", DAY0 + D + H);
    const pt = list.find((m) => m.metric === "playtime")!;
    expect(pt.value).toBe(30);
    expect(pt.delta).toBeCloseTo(50);
  });
});

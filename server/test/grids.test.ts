import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { grid } from "../src/grids";
import { batch, buy, D, DAY0, H, ingest, play } from "./helpers";

const G = "my-game";

describe("grid", () => {
  it("retention grid marks today partial", async () => {
    await play(1, DAY0 + H, 5, true);
    await play(2, DAY0 + H, 5, true);
    await play(1, DAY0 + D + H, 5); // D1 (finished day)
    await play(2, DAY0 + 2 * D + H, 5); // D2 = today, in progress
    const now = DAY0 + 2 * D + 2 * H;
    const g = await grid(env, G, "retention", {}, now);
    expect(g.columns).toEqual(["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D14", "D30"]);
    const row = g.rows.find((r) => r.label === "2026-12-10")!;
    expect(row.size).toBe(2);
    expect(row.cells[0]).toEqual({ rate: 0.5, count: 1, partial: false });
    expect(row.cells[1]).toEqual({ rate: 0.5, count: 1, partial: true });
    expect(row.cells[2]).toBeNull();
  });

  it("average ignores partial cells", async () => {
    await play(1, DAY0 - D + H, 5, true); // cohort Dec 9, 1 player
    await play(1, DAY0 + H, 5); // D1 of Dec 9: 100 %
    await play(2, DAY0 + H, 5, true); // cohort Dec 10
    await play(3, DAY0 + H, 5, true);
    await play(2, DAY0 + D + H, 5); // D1 of Dec 10 = today, partial
    const g = await grid(env, G, "retention", {}, DAY0 + D + 2 * H);
    expect(g.average[0]).toBe(1);
  });

  it("weights the average by cohort size", async () => {
    for (const u of [1, 2, 3, 4]) await play(u, DAY0 - 2 * D + H, 5, true); // 4 players, 1 returns
    await play(1, DAY0 - D + H, 5);
    await play(5, DAY0 - D + 2 * H, 5, true); // 1 player, returns
    await play(5, DAY0 + H, 5);
    const g = await grid(env, G, "retention", {}, DAY0 + D + H);
    expect(g.average[0]).toBeCloseTo(2 / 5);
  });

  it("filter by device", async () => {
    await ingest(batch([{ t: "start", u: 1, ts: DAY0 + H, new: true }, { t: "device", u: 1, device: "phone" }, { t: "end", u: 1, ts: DAY0 + 2 * H }]));
    await ingest(batch([{ t: "start", u: 2, ts: DAY0 + H, new: true }, { t: "device", u: 2, device: "desktop" }, { t: "end", u: 2, ts: DAY0 + 2 * H }]));
    const g = await grid(env, G, "retention", { device: "phone" }, DAY0 + 2 * D);
    expect(g.rows.map((r) => r.size)).toEqual([1]);
    const both = await grid(env, G, "playtime", { device: "phone", country: "??" }, DAY0 + 2 * D);
    expect(both.rows[0].cells[0]).toEqual({ rate: 60, count: 1, partial: false });
  });

  it("survival counts first session only", async () => {
    await play(1, DAY0 + H, 0.75, true); // 45 s
    await play(1, DAY0 + 2 * H, 30); // second session, ignored
    await play(2, DAY0 + H, 6, true); // 6 min
    const g = await grid(env, G, "survival", {}, DAY0 + 2 * D);
    expect(g.columns).toEqual(["30 s", "1 min", "2 min", "5 min", "10 min", "20 min"]);
    const row = g.rows[0];
    expect(row.cells.map((c) => c!.count)).toEqual([2, 1, 1, 1, 0, 0]);
    expect(row.cells[0]!.rate).toBe(1);
  });

  it("playtime grid gives minutes per active player per day", async () => {
    await play(1, DAY0 + H, 20, true);
    await play(2, DAY0 + H, 10, true);
    await play(1, DAY0 + D + H, 40);
    const g = await grid(env, G, "playtime", {}, DAY0 + 3 * D);
    expect(g.columns[0]).toBe("J0");
    const row = g.rows[0];
    expect(row.cells[0]).toEqual({ rate: 15, count: 2, partial: false });
    expect(row.cells[1]).toEqual({ rate: 40, count: 1, partial: false });
  });

  it("conversion and revenue are cumulative", async () => {
    await play(1, DAY0 + H, 5, true);
    await play(2, DAY0 + H, 5, true);
    await buy(1, DAY0 + D + H, 100, "x");
    const conv = await grid(env, G, "conversion", {}, DAY0 + 3 * D);
    expect(conv.rows[0].cells.slice(0, 3).map((c) => c!.rate)).toEqual([0, 0.5, 0.5]);
    const rev = await grid(env, G, "revenue", {}, DAY0 + 3 * D);
    expect(rev.rows[0].cells.slice(0, 3).map((c) => c!.rate)).toEqual([0, 50, 50]);
  });

  it("version grid groups cohorts by place_version of first session", async () => {
    await play(1, DAY0 + H, 5, true, { version: 100 });
    await play(1, DAY0 + D + H, 5, false, { version: 101 });
    await play(2, DAY0 + D + 2 * H, 5, true, { version: 101 });
    const g = await grid(env, G, "version", {}, DAY0 + 5 * D);
    expect(g.rows.map((r) => [r.label, r.size])).toEqual([["v100", 1], ["v101", 1]]);
    expect(g.rows[0].cells[0]!.rate).toBe(1);
    expect(g.rows[1].cells[0]!.rate).toBe(0);
  });

  it("heatmap buckets by UTC weekday and hour", async () => {
    // 2026-12-10 is a Thursday. One server with 6 players for the whole 14:00 hour.
    const hbs = Array.from({ length: 60 }, (_, i) => ({ t: "hb", ts: DAY0 + 14 * H + i * 60, players: 6 }));
    await ingest(batch(hbs));
    const g = await grid(env, G, "heatmap", {}, DAY0 + D);
    expect(g.rows.map((r) => r.label)).toEqual(["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"]);
    expect(g.columns).toHaveLength(24);
    expect(g.rows[3].cells[14]!.rate).toBeCloseTo(6);
    expect(g.rows[3].cells[13]!.rate).toBe(0);
  });
});

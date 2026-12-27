import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { queryMetric, syncRoblox } from "../src/roblox";
import { D, DAY0, play, rows } from "./helpers";

const GAME = { id: "my-game", name: "TP", universeId: 42 };
type Call = { url: string; method: string; body: any; key: string | null };

function mockFetch(handler: (c: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : null,
      key: new Headers(init?.headers).get("x-api-key"),
    };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  };
  return { calls, fetcher: fetcher as typeof fetch };
}

const point = (day: string, value: number, status = "Valid") => ({ time: `${day}T00:00:00Z`, value, status });
const done = (points: unknown[]) => ({ path: "x", done: true, response: { values: [{ breakdowns: [], dataPoints: points }] } });
const bench = (day: string, p50: number, p90: number) => ({
  result: { values: [50, 90].map((p) => ({ breakdownValue: [{ dimension: "Percentile", value: String(p) }], dataPoints: [{ time: `${day}T00:00:00Z`, value: p === 50 ? p50 : p90, metadata: { benchmarkType: "BENCHMARK_TYPE_GENRE", genre: "Simulation" } }] })) },
});
const noSleep = async () => {};

describe("roblox", () => {
  it("polls async operation until done", async () => {
    const m = mockFetch((c) => (c.method === "POST"
      ? { status: 202, json: { path: "operations/abc", done: false } }
      : { json: done([point("2026-12-09", 0.2)]) }));
    const res = await queryMetric("k", 42, "ForwardD1Retention", "2026-12-01T00:00:00Z", "2026-12-10T00:00:00Z", { fetcher: m.fetcher, sleep: noSleep });
    expect(res).toEqual([{ day: "2026-12-09", value: 0.2, status: "Valid" }]);
    expect(m.calls[0]).toMatchObject({ url: "https://apis.roblox.com/analytics-query-api/v1/universes/42/metrics", method: "POST", key: "k" });
    expect(m.calls[0].body).toEqual({ metric: "ForwardD1Retention", granularity: "OneDay", startTime: "2026-12-01T00:00:00Z", endTime: "2026-12-10T00:00:00Z" });
    expect(m.calls[1].url).toBe("https://apis.roblox.com/analytics-query-api/operations/abc");
  });

  it("benchmark end date is inclusive, analytics end date exclusive", async () => {
    const m = mockFetch((c) => (c.url.includes("benchmark") ? { json: bench("2026-12-09", 0.07, 0.16) } : { json: done([]) }));
    await syncRoblox(env, GAME, DAY0 + 3600, { fetcher: m.fetcher, sleep: noSleep });
    const a = m.calls.find((c) => c.url.includes("analytics-query-api"))!;
    const b = m.calls.find((c) => c.url.includes("benchmark"))!;
    expect(a.body.endTime).toBe("2026-12-10T00:00:00Z");
    expect(a.body.startTime).toBe("2026-11-30T00:00:00Z");
    expect(b.body).toMatchObject({ endTime: "2026-12-09T00:00:00Z", benchmarkType: "BENCHMARK_TYPE_GENRE", percentiles: [50, 90] });
    expect(await rows("SELECT metric, percentile, value, genre FROM roblox_benchmarks WHERE metric = 'd1' ORDER BY percentile")).toEqual([
      { metric: "d1", percentile: 50, value: 0.07, genre: "Simulation" },
      { metric: "d1", percentile: 90, value: 0.16, genre: "Simulation" },
    ]);
  });

  it("writes only roblox tables", async () => {
    await play(1, DAY0 - D + 3600, 10, true);
    const count = async () => (await rows<{ n: number }>(
      "SELECT (SELECT COUNT(*) FROM sessions) + (SELECT COUNT(*) FROM players) + (SELECT COUNT(*) FROM purchases) + (SELECT COUNT(*) FROM daily_metrics) AS n"))[0].n;
    const before = await count();
    const m = mockFetch((c) => (c.url.includes("benchmark") ? { json: bench("2026-12-09", 1, 2) } : { json: done([point("2026-12-09", 0.33)]) }));
    const res = await syncRoblox(env, GAME, DAY0 + 3600, { fetcher: m.fetcher, sleep: noSleep });
    expect(res.failed).toEqual([]);
    expect(await count()).toBe(before);
    expect(await rows("SELECT value, status FROM roblox_daily WHERE metric = 'd1'")).toEqual([{ value: 0.33, status: "Valid" }]);
  });

  it("normalizes percent values of rate metrics to fractions", async () => {
    const m = mockFetch((c) => (c.url.includes("benchmark") ? { json: bench("2026-12-09", 7.8, 16) } : { json: done([point("2026-12-09", c.body?.metric === "AveragePlayTimeMinutesPerDAU" ? 17 : 20)]) }));
    await syncRoblox(env, GAME, DAY0 + 3600, { fetcher: m.fetcher, sleep: noSleep });
    expect(await rows("SELECT value FROM roblox_daily WHERE metric = 'd1'")).toEqual([{ value: 0.2 }]);
    expect(await rows("SELECT value FROM roblox_daily WHERE metric = 'playtime'")).toEqual([{ value: 17 }]);
    expect(await rows("SELECT value FROM roblox_benchmarks WHERE metric = 'd1' AND percentile = 90")).toEqual([{ value: 0.16 }]);
  });

  it("keeps last values when Open Cloud fails", async () => {
    await env.DB.prepare("INSERT INTO roblox_daily VALUES ('my-game', '2026-12-08', 'd1', 0.1, 'Valid', 1)").run();
    const m = mockFetch(() => ({ status: 500, json: { error: "boom" } }));
    const res = await syncRoblox(env, GAME, DAY0 + 3600, { fetcher: m.fetcher, sleep: noSleep });
    expect(res.ok).toBe(0);
    expect(res.failed).toContain("ForwardD1Retention");
    expect(await rows("SELECT value FROM roblox_daily")).toEqual([{ value: 0.1 }]);
  });

  it("gives up an endless async operation", async () => {
    const m = mockFetch(() => ({ status: 202, json: { path: "operations/slow", done: false } }));
    await expect(queryMetric("k", 42, "DailyActiveUsers", "a", "b", { fetcher: m.fetcher, sleep: noSleep })).rejects.toThrow();
    expect(m.calls.length).toBe(11);
  });
});

import { type Env, type Game, robloxKey } from "./config";
import { addDays, dayOf } from "./time";

const QUERY_BASE = "https://apis.roblox.com/analytics-query-api";
const BENCH_BASE = "https://apis.roblox.com/analytics-benchmark/v1/universes";
const MAX_POLLS = 10;
const LOOKBACK_DAYS = 10;

/** Roblox metric name → our id. Ids with a `rate` flag are stored as 0-1 fractions. */
export const ROBLOX_METRICS: { roblox: string; id: string; rate: boolean; bench: boolean }[] = [
  { roblox: "AveragePlayTimeMinutesPerDAU", id: "playtime", rate: false, bench: true },
  { roblox: "ForwardD1Retention", id: "d1", rate: true, bench: true },
  { roblox: "ForwardD7Retention", id: "d7", rate: true, bench: true },
  { roblox: "ForwardD30Retention", id: "d30", rate: true, bench: false },
  { roblox: "PayingUsersCVR", id: "conversion", rate: true, bench: true },
  { roblox: "AverageRevenuePerPayingUser", id: "arppu", rate: false, bench: true },
  { roblox: "DailyActiveUsers", id: "dau", rate: false, bench: false },
  { roblox: "RFYPlayThroughRate", id: "ptr", rate: true, bench: true },
  { roblox: "QualifiedEndToEndCVR", id: "qptr", rate: true, bench: false },
  { roblox: "UniqueUsersWithImpressions", id: "impressions", rate: false, bench: false },
];

export type Io = { fetcher?: typeof fetch; sleep?: (ms: number) => Promise<void> };
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function call(io: Io, key: string, url: string, body?: unknown): Promise<any> {
  const res = await (io.fetcher ?? fetch)(url, {
    method: body ? "POST" : "GET",
    headers: { "x-api-key": key, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status !== 200 && res.status !== 202) throw new Error(`Roblox ${res.status} on ${url}`);
  return res.json();
}

/** Daily values of one Analytics Query API metric; `endTime` is exclusive. */
export async function queryMetric(
  key: string, universeId: number, metric: string, startTime: string, endTime: string, io: Io = {},
): Promise<{ day: string; value: number; status: string }[]> {
  let op = await call(io, key, `${QUERY_BASE}/v1/universes/${universeId}/metrics`, { metric, granularity: "OneDay", startTime, endTime });
  for (let i = 0; !op?.done; i++) {
    if (i >= MAX_POLLS || typeof op?.path !== "string") throw new Error(`Roblox ${metric}: operation not done`);
    await (io.sleep ?? defaultSleep)(2000);
    op = await call(io, key, `${QUERY_BASE}/${op.path}`);
  }
  if (op.error) throw new Error(`Roblox ${metric}: ${op.error.message ?? op.error.code}`);
  const out: { day: string; value: number; status: string }[] = [];
  for (const v of op.response?.values ?? []) {
    if (v.breakdowns?.length) continue;
    for (const p of v.dataPoints ?? []) {
      if (typeof p.value === "number" && typeof p.time === "string") out.push({ day: p.time.slice(0, 10), value: p.value, status: p.status ?? "Valid" });
    }
  }
  return out;
}

/** Genre benchmarks (percentiles 50 and 90); `endTime` is inclusive. */
export async function queryBenchmark(
  key: string, universeId: number, metric: string, startTime: string, endTime: string, io: Io = {},
): Promise<{ day: string; percentile: 50 | 90; value: number; genre: string }[]> {
  const res = await call(io, key, `${BENCH_BASE}/${universeId}/benchmarks`, {
    metric, startTime, endTime, benchmarkType: "BENCHMARK_TYPE_GENRE", percentiles: [50, 90],
  });
  const out: { day: string; percentile: 50 | 90; value: number; genre: string }[] = [];
  for (const v of res?.result?.values ?? []) {
    const p = Number((v.breakdownValue ?? []).find((b: any) => b.dimension === "Percentile")?.value);
    if (p !== 50 && p !== 90) continue;
    for (const d of v.dataPoints ?? []) {
      if (typeof d.value === "number" && typeof d.time === "string") {
        out.push({ day: d.time.slice(0, 10), percentile: p, value: d.value, genre: d.metadata?.genre ?? "" });
      }
    }
  }
  return out;
}

/** Roblox sometimes may express rates in percent: anything above 1 is taken as a percent. */
const normalize = (rate: boolean, v: number) => (rate && v > 1 ? v / 100 : v);
const iso = (day: string) => `${day}T00:00:00Z`;

/** Fetch the last days of Roblox figures into the roblox_* tables only. Never touches our own tables. */
export async function syncRoblox(env: Env, game: Game, now: number, io: Io = {}): Promise<{ ok: number; failed: string[] }> {
  const key = robloxKey(env, game.id);
  if (!key) return { ok: 0, failed: ["no-api-key"] };
  const today = dayOf(now);
  const start = iso(addDays(today, -LOOKBACK_DAYS));
  const fetchedAt = now;
  let ok = 0;
  const failed: string[] = [];
  for (const m of ROBLOX_METRICS) {
    try {
      const points = await queryMetric(key, game.universeId, m.roblox, start, iso(today), io);
      if (points.length) {
        await env.DB.batch(points.map((p) => env.DB.prepare(
          "INSERT OR REPLACE INTO roblox_daily (game_id, day, metric, value, status, fetched_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(game.id, p.day, m.id, normalize(m.rate, p.value), p.status, fetchedAt)));
      }
      ok++;
    } catch {
      failed.push(m.roblox);
    }
    if (!m.bench) continue;
    try {
      const points = await queryBenchmark(key, game.universeId, m.roblox, start, iso(addDays(today, -1)), io);
      if (points.length) {
        await env.DB.batch(points.map((p) => env.DB.prepare(
          "INSERT OR REPLACE INTO roblox_benchmarks (game_id, day, metric, percentile, value, genre) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(game.id, p.day, m.id, p.percentile, normalize(m.rate, p.value), p.genre)));
      }
    } catch {
      failed.push(`benchmark:${m.roblox}`);
    }
  }
  return { ok, failed };
}

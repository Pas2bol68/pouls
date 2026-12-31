import type { Env } from "./config";
import { SESSION_END_SQL } from "./sessions";
import { addDays, DAY, dayOf, dayStart } from "./time";

export type MetricId = "playtime" | "d1" | "d7" | "ptr" | "conversion" | "arppu" | "dau";
export type OwnMetric = Exclude<MetricId, "ptr">;
export type DeltaKind = "pt" | "rel";
export type DayValues = Record<OwnMetric, number | null>;
export type PeriodMetric = { metric: OwnMetric; value: number | null; delta: number | null; deltaKind: DeltaKind };

export const OWN_METRICS: OwnMetric[] = ["playtime", "d1", "d7", "conversion", "arppu", "dau"];
export const DELTA_KIND: Record<MetricId, DeltaKind> = {
  playtime: "rel", d1: "pt", d7: "pt", ptr: "pt", conversion: "pt", arppu: "rel", dau: "rel",
};
/** A finished day is cached once this long after its end (late batches, orphan closing). */
const SETTLE = 600;

const nowSec = () => Math.floor(Date.now() / 1000);
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

export async function retention(env: Env, game: string, cohortDay: string, n: number, cutoff?: number) {
  const from = dayStart(cohortDay) + n * DAY;
  const to = Math.min(from + DAY, cutoff ?? Infinity);
  // Walk the sessions of that one day and look each player up by key. The other way round
  // (per player, search the sessions) reads players × sessions rows: millions a day.
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM players WHERE game_id = ?1 AND first_day = ?2) AS cohort,
            (SELECT COUNT(DISTINCT s.user_hash) FROM sessions s INDEXED BY sessions_game_start
             CROSS JOIN players p ON p.game_id = ?1 AND p.user_hash = s.user_hash
             WHERE s.game_id = ?1 AND s.start_ts >= ?3 AND s.start_ts < ?4 AND p.first_day = ?2) AS returned`,
  ).bind(game, cohortDay, from, to).first<{ cohort: number; returned: number | null }>();
  const cohort = row?.cohort ?? 0;
  const returned = row?.returned ?? 0;
  return { cohort, returned, rate: ratio(returned, cohort) };
}

/** Our own values for one UTC day, optionally only up to `cutoff`. */
export async function dayMetrics(env: Env, game: string, day: string, cutoff?: number, now = nowSec()): Promise<DayValues> {
  const from = dayStart(day);
  const to = Math.min(from + DAY, cutoff ?? Infinity, now);
  // Sessions started that day, then those started before and still running into it.
  const cols = `user_hash, start_ts, ${SESSION_END_SQL} AS e`;
  const play = await env.DB.prepare(
    `SELECT COUNT(DISTINCT user_hash) AS dau, COALESCE(SUM(MIN(e, ?4) - MAX(start_ts, ?3)), 0) AS secs
     FROM (SELECT ${cols} FROM sessions INDEXED BY sessions_game_start WHERE game_id = ?2 AND start_ts >= ?3 AND start_ts < ?4
           UNION ALL
           SELECT ${cols} FROM sessions INDEXED BY sessions_game_end WHERE game_id = ?2 AND end_ts > ?3 AND start_ts < ?3
           UNION ALL
           SELECT ${cols} FROM sessions INDEXED BY sessions_game_end WHERE game_id = ?2 AND end_ts IS NULL AND start_ts < ?3)
     WHERE MIN(e, ?4) - MAX(start_ts, ?3) > 0`,
  ).bind(now, game, from, to).first<{ dau: number; secs: number }>();
  const pay = await env.DB.prepare(
    "SELECT COUNT(DISTINCT user_hash) AS payers, COALESCE(SUM(robux), 0) AS robux FROM purchases WHERE game_id = ?1 AND ts >= ?2 AND ts < ?3",
  ).bind(game, from, to).first<{ payers: number; robux: number }>();
  const dau = play?.dau ?? 0;
  const payers = pay?.payers ?? 0;
  const [d1, d7] = await Promise.all([
    retention(env, game, addDays(day, -1), 1, cutoff),
    retention(env, game, addDays(day, -7), 7, cutoff),
  ]);
  return {
    playtime: dau > 0 ? (play!.secs / 60) / dau : null,
    d1: d1.rate,
    d7: d7.rate,
    conversion: ratio(payers, dau),
    arppu: ratio(pay?.robux ?? 0, payers),
    dau,
  };
}

/** Delta in points (rates stored as 0-1 fractions) or in relative %. */
export function compare(cur: number | null, prev: number | null, kind: DeltaKind): number | null {
  if (cur === null || prev === null) return null;
  if (kind === "pt") return (cur - prev) * 100;
  return prev === 0 ? null : ((cur - prev) / prev) * 100;
}

export async function rollupDay(env: Env, game: string, day: string, now = nowSec()): Promise<DayValues> {
  const v = await dayMetrics(env, game, day, undefined, now);
  await env.DB.batch(
    OWN_METRICS.map((m) =>
      env.DB.prepare("INSERT OR REPLACE INTO daily_metrics (game_id, day, metric, value) VALUES (?, ?, ?, ?)").bind(game, day, m, v[m]),
    ),
  );
  return v;
}

/** Values of a finished day: from the cache when settled, computed (and cached) otherwise. */
export async function finishedDay(env: Env, game: string, day: string, now = nowSec()): Promise<DayValues> {
  const settled = now >= dayStart(day) + DAY + SETTLE;
  if (settled) {
    const rows = (await env.DB.prepare("SELECT metric, value FROM daily_metrics WHERE game_id = ? AND day = ?").bind(game, day)
      .all<{ metric: OwnMetric; value: number | null }>()).results;
    if (rows.length === OWN_METRICS.length) return Object.fromEntries(rows.map((r) => [r.metric, r.value])) as DayValues;
    return rollupDay(env, game, day, now);
  }
  return dayMetrics(env, game, day, undefined, now);
}

function mean(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

async function averageDays(env: Env, game: string, lastDay: string, n: number, now: number): Promise<DayValues> {
  const days = await Promise.all(Array.from({ length: n }, (_, i) => finishedDay(env, game, addDays(lastDay, -i), now)));
  return Object.fromEntries(OWN_METRICS.map((m) => [m, mean(days.map((d) => d[m]))])) as DayValues;
}

export async function periodMetrics(
  env: Env, game: string, period: "day" | "7d" | "30d", view: "yesterday" | "today", now = nowSec(),
): Promise<PeriodMetric[]> {
  const today = dayOf(now);
  const yesterday = addDays(today, -1);
  let cur: DayValues;
  let prev: DayValues;
  if (period === "day" && view === "today") {
    cur = await dayMetrics(env, game, today, now, now);
    prev = await dayMetrics(env, game, yesterday, now - DAY, now);
  } else if (period === "day") {
    cur = await finishedDay(env, game, yesterday, now);
    prev = await finishedDay(env, game, addDays(yesterday, -1), now);
  } else {
    const n = period === "7d" ? 7 : 30;
    cur = await averageDays(env, game, yesterday, n, now);
    prev = await averageDays(env, game, addDays(yesterday, -n), n, now);
  }
  return OWN_METRICS.map((metric) => ({
    metric, value: cur[metric], delta: compare(cur[metric], prev[metric], DELTA_KIND[metric]), deltaKind: DELTA_KIND[metric],
  }));
}

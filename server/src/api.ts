import { type Env, getGame, getGames, hashUser } from "./config";
import { grid, type GridKind } from "./grids";
import { compare, DELTA_KIND, finishedDay, type MetricId, type OwnMetric, periodMetrics } from "./metrics";
import { notes } from "./notes";
import { syncRoblox } from "./roblox";
import { closeOrphans, SILENT_AFTER } from "./sessions";
import { addDays, dayOf, dayStart } from "./time";

const CARD_ORDER: MetricId[] = ["playtime", "d1", "d7", "conversion", "arppu", "ptr"];
const METRICS: MetricId[] = [...CARD_ORDER, "dau"];
const GRIDS: Record<MetricId, GridKind[]> = {
  d1: ["retention", "version"], d7: ["retention", "version"], playtime: ["playtime", "survival"],
  conversion: ["conversion"], arppu: ["revenue"], dau: ["heatmap"], ptr: [],
};
const GRID_KINDS = new Set<GridKind>(["retention", "playtime", "conversion", "revenue", "version", "survival", "heatmap"]);
type Badge = "top10" | "above" | "below" | null;
type Bench = { p50: number; p90: number } | null;

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export function badge(value: number | null, bench: Bench): Badge {
  if (value === null || !bench) return null;
  return value >= bench.p90 ? "top10" : value >= bench.p50 ? "above" : "below";
}

/** Average of the last 7 days of benchmarks available for a metric. */
async function benchFor(env: Env, game: string, metric: string) {
  const res = (await env.DB.prepare(
    `SELECT day, percentile, value, genre FROM roblox_benchmarks WHERE game_id = ?1 AND metric = ?2
     AND day IN (SELECT DISTINCT day FROM roblox_benchmarks WHERE game_id = ?1 AND metric = ?2 ORDER BY day DESC LIMIT 7)`,
  ).bind(game, metric).all<{ day: string; percentile: number; value: number; genre: string }>()).results;
  if (!res.length) return null;
  const avg = (p: number) => { const v = res.filter((r) => r.percentile === p).map((r) => r.value); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 1e9) / 1e9 : null; };
  const p50 = avg(50);
  const p90 = avg(90);
  const days = res.map((r) => r.day).sort();
  return { bench: p50 !== null && p90 !== null ? { p50, p90 } : null, from: days[0], to: days[days.length - 1], genre: res[0].genre };
}

async function robloxSeries(env: Env, game: string, metric: string) {
  return (await env.DB.prepare("SELECT day, value FROM roblox_daily WHERE game_id = ? AND metric = ? ORDER BY day DESC LIMIT 40")
    .bind(game, metric).all<{ day: string; value: number }>()).results;
}

async function ptrCard(env: Env, game: string) {
  const s = await robloxSeries(env, game, "ptr");
  const b = await benchFor(env, game, "ptr");
  const value = s[0]?.value ?? null;
  return {
    metric: "ptr" as const, value, delta: compare(value, s[1]?.value ?? null, "pt"), deltaKind: "pt" as const,
    bench: b?.bench ?? null, badge: badge(value, b?.bench ?? null), asOf: s[0]?.day,
  };
}

/** Players in a session right now, on servers still sending heartbeats. */
async function online(env: Env, game: string, now: number): Promise<number> {
  const r = await env.DB.prepare(
    `SELECT COUNT(DISTINCT user_hash) AS n FROM sessions INDEXED BY sessions_game_end
     WHERE game_id = ?1 AND end_ts IS NULL AND start_ts <= ?2 AND last_seen_ts >= ?2 - ${SILENT_AFTER}`,
  ).bind(game, now).first<{ n: number }>();
  return r?.n ?? 0;
}

function params(url: URL) {
  const period = (["day", "7d", "30d"].includes(url.searchParams.get("period") ?? "") ? url.searchParams.get("period") : "day") as "day" | "7d" | "30d";
  const view = (url.searchParams.get("view") === "today" ? "today" : "yesterday") as "today" | "yesterday";
  const nowParam = Number(url.searchParams.get("now"));
  const now = Number.isFinite(nowParam) && nowParam > 0 ? Math.floor(nowParam) : Math.floor(Date.now() / 1000);
  return { period, view, now };
}

async function summary(env: Env, game: string, url: URL) {
  const { period, view, now } = params(url);
  await closeOrphans(env, now);
  const today = dayOf(now);
  const own = await periodMetrics(env, game, period, view, now);
  const cards = [];
  for (const id of CARD_ORDER) {
    if (id === "ptr") { cards.push(await ptrCard(env, game)); continue; }
    const m = own.find((x) => x.metric === id)!;
    const b = await benchFor(env, game, id);
    cards.push({ ...m, bench: b?.bench ?? null, badge: badge(m.value, b?.bench ?? null) });
  }
  const range = await benchFor(env, game, "d1");
  return {
    computedAt: now,
    view: { day: view === "today" ? today : addDays(today, -1), cutoffHour: view === "today" ? new Date(now * 1000).getUTCHours() : undefined },
    benchRange: range ? { from: range.from, to: range.to, genre: range.genre } : null,
    live: { online: await online(env, game, now), dauYesterday: (await finishedDay(env, game, addDays(today, -1), now)).dau },
    notes: await notes(env, game, view, now),
    cards,
  };
}

async function metricDetail(env: Env, game: string, metric: MetricId, url: URL) {
  const { now } = params(url);
  await closeOrphans(env, now);
  const today = dayOf(now);
  const b = await benchFor(env, game, metric);
  const rseries = await robloxSeries(env, game, metric);
  const rByDay = new Map(rseries.map((r) => [r.day, r.value]));
  const benchRows = (await env.DB.prepare("SELECT day, percentile, value FROM roblox_benchmarks WHERE game_id = ? AND metric = ?")
    .bind(game, metric).all<{ day: string; percentile: number; value: number }>()).results;
  const p = (day: string, pc: number) => benchRows.find((r) => r.day === day && r.percentile === pc)?.value ?? null;

  const days = Array.from({ length: 30 }, (_, i) => addDays(today, -30 + i));
  const daily = [];
  for (const day of days) {
    const value = metric === "ptr" ? rByDay.get(day) ?? null : (await finishedDay(env, game, day, now))[metric as OwnMetric];
    daily.push({ day, value, roblox: rByDay.get(day) ?? null, p50: p(day, 50), p90: p(day, 90) });
  }

  let yesterday: { value: number | null; delta: number | null };
  let todayVal: { value: number | null; delta: number | null; cutoffHour: number } | null;
  if (metric === "ptr") {
    const c = await ptrCard(env, game);
    yesterday = { value: c.value, delta: c.delta };
    todayVal = null;
  } else {
    const y = (await periodMetrics(env, game, "day", "yesterday", now)).find((m) => m.metric === metric)!;
    const t = (await periodMetrics(env, game, "day", "today", now)).find((m) => m.metric === metric)!;
    yesterday = { value: y.value, delta: y.delta };
    todayVal = { value: t.value, delta: t.delta, cutoffHour: new Date(now * 1000).getUTCHours() };
  }

  const versions = (await env.DB.prepare("SELECT place_version AS version, first_seen_ts AS ts FROM versions WHERE game_id = ? ORDER BY place_version")
    .bind(game).all<{ version: number; ts: number }>()).results;
  const markers = versions.slice(1).filter((v) => v.ts >= dayStart(days[0]) && v.ts < now)
    .map((v, i) => ({ n: i + 1, day: dayOf(v.ts), version: v.version }));

  const ptrTable = metric === "ptr"
    ? await Promise.all(["ptr", "qptr", "impressions"].map(async (m) => ({ metric: m, series: await robloxSeries(env, game, m) })))
    : undefined;

  return {
    metric, deltaKind: DELTA_KIND[metric],
    yesterday, today: todayVal,
    bench: b?.bench ?? null, badge: badge(yesterday.value, b?.bench ?? null), benchRange: b ? { from: b.from, to: b.to, genre: b.genre } : null,
    robloxCheck: rseries[0] ? { day: rseries[0].day, value: rseries[0].value } : null,
    daily, markers, grids: GRIDS[metric], ptrTable,
  };
}

export async function handleApi(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "");
  if (path === "/games") return json(getGames(env).map(({ id, name }) => ({ id, name })));
  const game = getGame(env, url.searchParams.get("game"));
  if (!game) return json({ error: "unknown game" }, 400);
  const { now } = params(url);

  switch (path) {
    case "/summary":
      return json(await summary(env, game.id, url));
    case "/metric": {
      const metric = url.searchParams.get("metric") as MetricId;
      if (!METRICS.includes(metric)) return json({ error: "unknown metric" }, 400);
      return json(await metricDetail(env, game.id, metric, url));
    }
    case "/grid": {
      const kind = url.searchParams.get("kind") as GridKind;
      if (!GRID_KINDS.has(kind)) return json({ error: "unknown grid" }, 400);
      const filter = { device: url.searchParams.get("device") || undefined, country: url.searchParams.get("country") || undefined };
      return json(await grid(env, game.id, kind, filter, now));
    }
    case "/filters": {
      const q = (col: string) => env.DB.prepare(`SELECT ${col} AS v, COUNT(*) AS n FROM players WHERE game_id = ? GROUP BY 1 ORDER BY 2 DESC`).bind(game.id).all<{ v: string; n: number }>();
      return json({ devices: (await q("device")).results, countries: (await q("country")).results });
    }
    case "/live":
      return json({ online: await online(env, game.id, now) });
    case "/player": {
      if (req.method !== "DELETE") return json({ error: "method" }, 405);
      const id = Number(url.searchParams.get("userId"));
      if (!Number.isInteger(id) || id <= 0) return json({ error: "bad userId" }, 400);
      const uh = await hashUser(env, id);
      const res = await env.DB.batch(["sessions", "players", "purchases"].map((t) =>
        env.DB.prepare(`DELETE FROM ${t} WHERE game_id = ? AND user_hash = ?`).bind(game.id, uh)));
      await env.DB.prepare("DELETE FROM daily_metrics WHERE game_id = ?").bind(game.id).run();
      return json({ deleted: res.reduce((a, r) => a + (r.meta.changes ?? 0), 0) });
    }
    case "/sync-roblox":
      if (req.method !== "POST") return json({ error: "method" }, 405);
      return json(await syncRoblox(env, game, Math.floor(Date.now() / 1000)));
  }
  return json({ error: "not found" }, 404);
}



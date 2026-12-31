import type { Env } from "./config";
import { SESSION_END_SQL } from "./sessions";
import { addDays, DAY, dayOf, dayStart } from "./time";

export type GridKind = "retention" | "playtime" | "conversion" | "revenue" | "version" | "survival" | "heatmap";
export type GridFilter = { device?: string; country?: string };
export type Cell = { rate: number | null; count: number | null; partial: boolean } | null;
export type GridRow = { label: string; size: number; cells: Cell[] };
export type Grid = { columns: string[]; rows: GridRow[]; average: (number | null)[] };

const COHORT_DAYS = 30;
const RET_OFFSETS = [1, 2, 3, 4, 5, 6, 7, 14, 30];
const CUM_OFFSETS = [0, 1, 2, 3, 4, 5, 6, 7, 14, 30];
const PLAY_OFFSETS = [0, 1, 2, 3, 4, 5, 6, 7];
const SURVIVAL = [30, 60, 120, 300, 600, 1200];
const SURVIVAL_LABELS = ["30 s", "1 min", "2 min", "5 min", "10 min", "20 min"];
const WEEKDAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

type Player = { user_hash: string; first_day: string; start: number; sessions: { s: number; e: number; v: number }[]; buys: { ts: number; robux: number }[] };

function filterSql(f: GridFilter, binds: unknown[]): string {
  let sql = "";
  if (f.device) { sql += " AND p.device = ?"; binds.push(f.device); }
  if (f.country) { sql += " AND p.country = ?"; binds.push(f.country); }
  return sql;
}

async function loadCohorts(env: Env, game: string, filter: GridFilter, now: number): Promise<Player[]> {
  const since = addDays(dayOf(now), -COHORT_DAYS);
  const pb: unknown[] = [game, since];
  const where = `p.game_id = ? AND p.first_day >= ?${filterSql(filter, pb)}`;
  const players = (await env.DB.prepare(`SELECT p.user_hash, p.first_day FROM players p WHERE ${where}`).bind(...pb)
    .all<{ user_hash: string; first_day: string }>()).results;
  const sb: unknown[] = [now, game, since];
  const sessions = (await env.DB.prepare(
    `SELECT s.user_hash, s.start_ts AS s, ${SESSION_END_SQL} AS e, s.place_version AS v
     FROM sessions s JOIN players p ON p.game_id = s.game_id AND p.user_hash = s.user_hash
     WHERE p.game_id = ?2 AND p.first_day >= ?3${filterSql(filter, sb)}
     ORDER BY s.start_ts`,
  ).bind(...sb).all<{ user_hash: string; s: number; e: number; v: number }>()).results;
  const bb: unknown[] = [game, since];
  const buys = (await env.DB.prepare(
    `SELECT b.user_hash, b.ts, b.robux FROM purchases b JOIN players p ON p.game_id = b.game_id AND p.user_hash = b.user_hash
     WHERE p.game_id = ? AND p.first_day >= ?${filterSql(filter, bb)}`,
  ).bind(...bb).all<{ user_hash: string; ts: number; robux: number }>()).results;

  const byUser = new Map<string, Player>();
  for (const p of players) byUser.set(p.user_hash, { ...p, start: dayStart(p.first_day), sessions: [], buys: [] });
  for (const s of sessions) byUser.get(s.user_hash)?.sessions.push({ s: s.s, e: Math.min(s.e, now), v: s.v });
  for (const b of buys) byUser.get(b.user_hash)?.buys.push({ ts: b.ts, robux: b.robux });
  return [...byUser.values()];
}

const groupBy = <T>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); (m.get(k) ?? m.set(k, []).get(k)!).push(x); }
  return m;
};

/** A cell for players whose day `n` (relative to their own first day) has started. */
function retentionCell(players: Player[], n: number, now: number): Cell {
  const eligible = players.filter((p) => p.start + n * DAY <= now);
  if (!eligible.length) return null;
  const count = eligible.filter((p) => p.sessions.some((s) => s.s >= p.start + n * DAY && s.s < p.start + (n + 1) * DAY)).length;
  const partial = eligible.some((p) => now < p.start + (n + 1) * DAY);
  return { rate: count / eligible.length, count, partial };
}

function cumulativeCell(players: Player[], n: number, now: number, value: (p: Player, until: number) => number): Cell {
  if (!players.length || players[0].start + n * DAY > now) return null;
  const until = players[0].start + (n + 1) * DAY;
  const count = players.reduce((a, p) => a + value(p, until), 0);
  return { rate: count / players.length, count, partial: now < until };
}

function playtimeCell(players: Player[], n: number, now: number): Cell {
  if (!players.length || players[0].start + n * DAY > now) return null;
  const from = players[0].start + n * DAY;
  const to = from + DAY;
  let active = 0;
  let secs = 0;
  for (const p of players) {
    const s = p.sessions.reduce((a, x) => a + Math.max(0, Math.min(x.e, to) - Math.max(x.s, from)), 0);
    if (s > 0) { active++; secs += s; }
  }
  return { rate: active ? secs / 60 / active : null, count: active, partial: now < to };
}

function average(rows: GridRow[], weight: (row: GridRow, cell: NonNullable<Cell>) => number): (number | null)[] {
  const cols = rows[0]?.cells.length ?? 0;
  return Array.from({ length: cols }, (_, i) => {
    let w = 0;
    let sum = 0;
    for (const r of rows) {
      const c = r.cells[i];
      if (!c || c.partial || c.rate === null) continue;
      const wi = weight(r, c);
      w += wi;
      sum += c.rate * wi;
    }
    return w > 0 ? sum / w : null;
  });
}

async function heatmap(env: Env, game: string, now: number): Promise<Grid> {
  const since = now - 28 * DAY;
  const sessions = (await env.DB.prepare(
    `SELECT start_ts AS s, ${SESSION_END_SQL} AS e FROM sessions WHERE game_id = ?2 AND start_ts >= ?3 AND start_ts < ?1`,
  ).bind(now, game, since).all<{ s: number; e: number }>()).results;
  const sums = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const seen = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const weekday = (ts: number) => (new Date(ts * 1000).getUTCDay() + 6) % 7;
  let first = Infinity;
  for (const x of sessions) {
    first = Math.min(first, x.s);
    const end = Math.min(x.e, now);
    for (let t = x.s; t < end;) {
      const next = Math.min(end, t - (t % 3600) + 3600);
      sums[weekday(t)][new Date(t * 1000).getUTCHours()] += next - t;
      t = next;
    }
  }
  if (sessions.length) {
    for (let t = Math.max(dayStart(dayOf(first)), since - (since % 3600)); t < now; t += 3600) {
      seen[weekday(t)][new Date(t * 1000).getUTCHours()]++;
    }
  }
  // 3600 seconds played within an hour = 1 average online player.
  const rows: GridRow[] = WEEKDAYS.map((label, d) => ({
    label,
    size: 0,
    cells: sums[d].map((s, h) => (seen[d][h] ? { rate: s / 3600 / seen[d][h], count: null, partial: false } : null)),
  }));
  return { columns: Array.from({ length: 24 }, (_, h) => `${h} h`), rows, average: average(rows, () => 1) };
}

export async function grid(env: Env, game: string, kind: GridKind, filter: GridFilter, now: number): Promise<Grid> {
  if (kind === "heatmap") return heatmap(env, game, now);
  const players = await loadCohorts(env, game, filter, now);
  const today = dayOf(now);

  if (kind === "version") {
    const byVersion = groupBy(players.filter((p) => p.sessions.length), (p) => String(p.sessions[0].v));
    const rows = [...byVersion.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([v, ps]) => ({
      label: `v${v}`, size: ps.length, cells: RET_OFFSETS.map((n) => retentionCell(ps, n, now)),
    }));
    return { columns: RET_OFFSETS.map((n) => `D${n}`), rows, average: average(rows, (r) => r.size) };
  }

  const cohorts = [...groupBy(players, (p) => p.first_day).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const row = (label: string, ps: Player[], cells: Cell[]): GridRow => ({ label, size: ps.length, cells });
  let columns: string[];
  let rows: GridRow[];
  let weight: (r: GridRow, c: NonNullable<Cell>) => number = (r) => r.size;

  switch (kind) {
    case "retention":
      columns = RET_OFFSETS.map((n) => `D${n}`);
      rows = cohorts.filter(([d]) => d < today).map(([d, ps]) => row(d, ps, RET_OFFSETS.map((n) => retentionCell(ps, n, now))));
      break;
    case "playtime":
      columns = PLAY_OFFSETS.map((n) => `J${n}`);
      rows = cohorts.map(([d, ps]) => row(d, ps, PLAY_OFFSETS.map((n) => playtimeCell(ps, n, now))));
      weight = (_, c) => c.count ?? 0;
      break;
    case "conversion":
      columns = CUM_OFFSETS.map((n) => `J${n}`);
      rows = cohorts.map(([d, ps]) => row(d, ps, CUM_OFFSETS.map((n) => cumulativeCell(ps, n, now, (p, until) => (p.buys.some((b) => b.ts < until) ? 1 : 0)))));
      break;
    case "revenue":
      columns = CUM_OFFSETS.map((n) => `J${n}`);
      rows = cohorts.map(([d, ps]) => row(d, ps, CUM_OFFSETS.map((n) => cumulativeCell(ps, n, now, (p, until) => p.buys.filter((b) => b.ts < until).reduce((a, b) => a + b.robux, 0)))));
      break;
    case "survival":
      columns = SURVIVAL_LABELS;
      rows = cohorts.map(([d, ps]) => {
        const firsts = ps.filter((p) => p.sessions.length).map((p) => p.sessions[0].e - p.sessions[0].s);
        const partial = d === today;
        return row(d, ps, SURVIVAL.map((t) => {
          if (!firsts.length) return null;
          const count = firsts.filter((x) => x >= t).length;
          return { rate: count / firsts.length, count, partial };
        }));
      });
      break;
    default:
      throw new Error(`unknown grid ${kind satisfies never}`);
  }
  return { columns, rows, average: average(rows, weight) };
}

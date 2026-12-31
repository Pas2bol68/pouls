import { type Env, getGames } from "./config";

/** Heartbeats arrive every minute, but `last_seen_ts` is only written this often: D1 bills each row written. */
export const SEEN_EVERY = 170;
/** A server that sent no heartbeat for this long is considered dead. Must stay well above SEEN_EVERY. */
export const SILENT_AFTER = 360;

/**
 * Effective end of a session, for SQL. Needs the `:now` value bound as `?1`.
 * Open sessions still heartbeating end "now"; silent ones end at their last sign of life.
 */
export const SESSION_END_SQL = `COALESCE(end_ts, CASE WHEN last_seen_ts >= ?1 - ${SILENT_AFTER} THEN ?1 ELSE last_seen_ts END)`;

/** Close sessions whose server went silent, at the server's last heartbeat. Returns how many were closed. */
export async function closeOrphans(env: Env, now: number): Promise<number> {
  let closed = 0;
  for (const { id } of getGames(env)) {
    // `game_id = ? AND end_ts IS NULL` uses an index: only open sessions are read.
    const where = `game_id = ?2 AND end_ts IS NULL AND last_seen_ts < ?1 - ${SILENT_AFTER}`;
    const [, res] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO ingest_stats (game_id, day, orphans)
         SELECT game_id, date(last_seen_ts, 'unixepoch'), COUNT(*) FROM sessions INDEXED BY sessions_game_end
         WHERE ${where} GROUP BY 1, 2
         ON CONFLICT (game_id, day) DO UPDATE SET orphans = orphans + excluded.orphans`,
      ).bind(now, id),
      env.DB.prepare(`UPDATE sessions INDEXED BY sessions_game_end SET end_ts = MAX(last_seen_ts, start_ts) WHERE ${where}`).bind(now, id),
    ]);
    closed += res.meta.changes ?? 0;
  }
  return closed;
}

import type { Env } from "./config";

/** A server that sent no heartbeat for this long is considered dead. */
export const SILENT_AFTER = 180;

/**
 * Effective end of a session, for SQL. Needs the `:now` value bound as `?1`.
 * Open sessions still heartbeating end "now"; silent ones end at their last sign of life.
 */
export const SESSION_END_SQL = `COALESCE(end_ts, CASE WHEN last_seen_ts >= ?1 - ${SILENT_AFTER} THEN ?1 ELSE last_seen_ts END)`;

/** Close sessions whose server went silent, at the server's last heartbeat. Returns how many were closed. */
export async function closeOrphans(env: Env, now: number): Promise<number> {
  const [, res] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO ingest_stats (game_id, day, orphans)
       SELECT game_id, date(last_seen_ts, 'unixepoch'), COUNT(*) FROM sessions
       WHERE end_ts IS NULL AND last_seen_ts < ?1 - ${SILENT_AFTER} GROUP BY 1, 2
       ON CONFLICT (game_id, day) DO UPDATE SET orphans = orphans + excluded.orphans`,
    ).bind(now),
    env.DB.prepare(
      `UPDATE sessions SET end_ts = MAX(last_seen_ts, start_ts) WHERE end_ts IS NULL AND last_seen_ts < ?1 - ${SILENT_AFTER}`,
    ).bind(now),
  ]);
  return res.meta.changes ?? 0;
}

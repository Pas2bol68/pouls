import { type Env, gameKey, getGame, hashUser, timingSafeEqual } from "./config";
import { dayOf } from "./time";

const DEVICES = new Set(["phone", "tablet", "desktop", "console", "unknown"]);
const MAX_EVENTS = 5000;

type Raw = Record<string, unknown>;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max = 64): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);

export async function handleIngest(req: Request, env: Env): Promise<Response> {
  let body: Raw;
  try {
    body = (await req.json()) as Raw;
  } catch {
    return new Response("bad json", { status: 400 });
  }
  const game = str(body?.game);
  const key = req.headers.get("x-game-key") ?? "";
  const expected = game ? gameKey(env, game) : undefined;
  if (!game || !getGame(env, game) || !expected || !timingSafeEqual(key, expected)) {
    return new Response("unauthorized", { status: 401 });
  }
  const server = str(body.server, 128);
  const version = Math.trunc(num(body.version) ?? 0);
  const events = body.events;
  if (!server || !Array.isArray(events) || events.length > MAX_EVENTS) {
    return new Response("bad batch", { status: 400 });
  }

  const now = Math.floor(Date.now() / 1000);
  const validTs = (v: unknown) => {
    const ts = num(v);
    return ts !== undefined && ts > 1_600_000_000 && ts < now + 3600 ? Math.floor(ts) : undefined;
  };
  const db = env.DB;
  const stmts: D1PreparedStatement[] = [];
  const hashes = new Map<number, string>();
  const userHash = async (u: unknown) => {
    const id = num(u);
    if (id === undefined || id <= 0) return undefined;
    let h = hashes.get(id);
    if (!h) {
      h = await hashUser(env, id);
      hashes.set(id, h);
    }
    return h;
  };
  const noteVersion = (ts: number) =>
    stmts.push(db.prepare("INSERT OR IGNORE INTO versions (game_id, place_version, first_seen_ts) VALUES (?, ?, ?)").bind(game, version, ts));

  for (const e of events as Raw[]) {
    if (!e || typeof e !== "object") continue;
    switch (e.t) {
      case "start": {
        const uh = await userHash(e.u);
        const ts = validTs(e.ts);
        if (!uh || ts === undefined) break;
        const isNew = e.new === true ? 1 : 0;
        const country = str(e.country, 8) ?? "??";
        stmts.push(
          db.prepare(
            `INSERT INTO players (game_id, user_hash, first_day, country) VALUES (?, ?, ?, ?)
             ON CONFLICT (game_id, user_hash) DO UPDATE SET
               first_day = COALESCE(players.first_day, excluded.first_day),
               country = excluded.country`,
          ).bind(game, uh, isNew ? dayOf(ts) : null, country),
          db.prepare(
            `INSERT OR IGNORE INTO sessions (id, game_id, user_hash, server_id, start_ts, last_seen_ts, place_version, device, country, is_new)
             VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT device FROM players WHERE game_id = ? AND user_hash = ?), 'unknown'), ?, ?)`,
          ).bind(`${game}|${server}|${uh}|${ts}`, game, uh, server, ts, ts, version, game, uh, country, isNew),
        );
        noteVersion(ts);
        break;
      }
      case "device": {
        const uh = await userHash(e.u);
        const device = str(e.device, 16);
        if (!uh || !device || !DEVICES.has(device)) break;
        stmts.push(
          db.prepare("UPDATE players SET device = ? WHERE game_id = ? AND user_hash = ?").bind(device, game, uh),
          db.prepare("UPDATE sessions SET device = ? WHERE game_id = ? AND server_id = ? AND user_hash = ? AND end_ts IS NULL").bind(device, game, server, uh),
        );
        break;
      }
      case "end": {
        const uh = await userHash(e.u);
        const ts = validTs(e.ts);
        if (!uh || ts === undefined) break;
        stmts.push(
          db.prepare(
            `UPDATE sessions SET end_ts = MAX(?, start_ts), last_seen_ts = MAX(last_seen_ts, ?)
             WHERE id = (SELECT id FROM sessions WHERE game_id = ? AND server_id = ? AND user_hash = ? AND end_ts IS NULL ORDER BY start_ts DESC LIMIT 1)`,
          ).bind(ts, ts, game, server, uh),
        );
        break;
      }
      case "buy": {
        const uh = await userHash(e.u);
        const ts = validTs(e.ts);
        const item = num(e.item);
        const robux = num(e.robux);
        const kind = e.kind === "pass" ? "pass" : e.kind === "product" ? "product" : undefined;
        if (!uh || ts === undefined || item === undefined || robux === undefined || robux < 0 || !kind) break;
        const id = str(e.id, 128) ?? `${uh}|${ts}|${item}`;
        stmts.push(
          db.prepare("INSERT OR IGNORE INTO purchases (id, game_id, user_hash, ts, kind, item_id, robux) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .bind(`${game}|${id}`, game, uh, ts, kind, Math.trunc(item), Math.round(robux)),
        );
        break;
      }
      case "hb": {
        const ts = validTs(e.ts);
        const players = num(e.players);
        if (ts === undefined || players === undefined || players < 0) break;
        stmts.push(
          db.prepare("INSERT OR IGNORE INTO heartbeats (game_id, server_id, ts, players, place_version) VALUES (?, ?, ?, ?, ?)")
            .bind(game, server, ts, Math.trunc(players), version),
          db.prepare("UPDATE sessions SET last_seen_ts = MAX(last_seen_ts, ?) WHERE game_id = ? AND server_id = ? AND end_ts IS NULL").bind(ts, game, server),
        );
        noteVersion(ts);
        break;
      }
    }
  }

  const dropped = Math.trunc(num(body.dropped) ?? 0);
  if (dropped > 0) {
    const day = dayOf(validTs(body.sent) ?? now);
    stmts.push(
      db.prepare(
        "INSERT INTO ingest_stats (game_id, day, dropped) VALUES (?, ?, ?) ON CONFLICT (game_id, day) DO UPDATE SET dropped = dropped + excluded.dropped",
      ).bind(game, day, dropped),
    );
  }
  if (stmts.length) await db.batch(stmts);
  return new Response(null, { status: 204 });
}

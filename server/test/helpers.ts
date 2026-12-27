import { env, SELF } from "cloudflare:test";

export const GAME = "my-game";
export const DAY0 = Date.UTC(2026, 11, 10) / 1000; // 2026-12-10 00:00 UTC

export type Ev = Record<string, unknown>;

export function batch(events: Ev[], extra: Record<string, unknown> = {}) {
  return { game: GAME, server: "srv-1", version: 100, sent: DAY0, dropped: 0, events, ...extra };
}

export async function ingest(body: unknown, key = "test-key") {
  return SELF.fetch("https://pouls.test/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", "x-game-key": key },
    body: JSON.stringify(body),
  });
}

export async function rows<T = Record<string, unknown>>(sql: string, ...binds: unknown[]): Promise<T[]> {
  return (await env.DB.prepare(sql).bind(...binds).all<T>()).results;
}

export const H = 3600;
export const D = 86400;

/** One full session (start + end) for user `u`, through the real ingest path. */
export async function play(u: number, start: number, minutes: number, isNew = false, extra: Record<string, unknown> = {}) {
  await ingest(batch([
    { t: "start", u, ts: start, new: isNew },
    { t: "end", u, ts: start + minutes * 60 },
  ], extra));
}

export async function buy(u: number, ts: number, robux: number, id: string) {
  await ingest(batch([{ t: "buy", u, ts, kind: "product", item: 1, robux, id }]));
}

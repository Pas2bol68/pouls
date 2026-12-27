export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  GAMES: string;
  GAME_KEYS: string;
  ROBLOX_API_KEYS: string;
  USER_SALT: string;
  DASHBOARD_PASSWORD: string;
  SESSION_SECRET: string;
};

export type Game = { id: string; name: string; universeId: number };

export function getGames(env: Env): Game[] {
  try {
    const games = JSON.parse(env.GAMES) as Game[];
    return Array.isArray(games) ? games : [];
  } catch {
    return [];
  }
}

export function getGame(env: Env, id: string | null): Game | undefined {
  return getGames(env).find((g) => g.id === id);
}

function secretMap(raw: string | undefined): Record<string, string> {
  try {
    const v = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export const gameKey = (env: Env, game: string) => secretMap(env.GAME_KEYS)[game];
export const robloxKey = (env: Env, game: string) => secretMap(env.ROBLOX_API_KEYS)[game];

const keyCache = new Map<string, Promise<CryptoKey>>();
export function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set(secret, k);
  }
  return k;
}

export async function hmacHex(secret: string, value: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function hashUser(env: Env, userId: number): Promise<string> {
  return hmacHex(env.USER_SALT, String(userId));
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

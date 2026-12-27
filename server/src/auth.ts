import { type Env, hmacHex, timingSafeEqual } from "./config";

const COOKIE = "pouls_session";
const TTL = 30 * 86400;

async function sign(env: Env, exp: number) {
  return `${exp}.${await hmacHex(env.SESSION_SECRET, `session:${exp}`)}`;
}

export async function isLoggedIn(req: Request, env: Env, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const raw = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw) return false;
  const exp = Number(raw.split(".")[0]);
  if (!Number.isFinite(exp) || exp < now) return false;
  return timingSafeEqual(raw, await sign(env, exp));
}

export async function handleLogin(req: Request, env: Env): Promise<Response> {
  let password = "";
  try {
    password = String(((await req.json()) as { password?: unknown }).password ?? "");
  } catch { /* empty */ }
  if (!env.DASHBOARD_PASSWORD || !timingSafeEqual(password, env.DASHBOARD_PASSWORD)) {
    await new Promise((r) => setTimeout(r, 400));
    return new Response("wrong password", { status: 401 });
  }
  const exp = Math.floor(Date.now() / 1000) + TTL;
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": `${COOKIE}=${await sign(env, exp)}; Path=/; Max-Age=${TTL}; HttpOnly; Secure; SameSite=Strict` },
  });
}

export function logout(): Response {
  return new Response(null, { status: 204, headers: { "set-cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` } });
}

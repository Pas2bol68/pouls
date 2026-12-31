import { handleLogin, isLoggedIn, logout } from "./auth";
import { handleApi } from "./api";
import { type Env, getGames } from "./config";
import { handleIngest } from "./ingest";
import { rollupDay } from "./metrics";
import { syncRoblox } from "./roblox";
import { closeOrphans } from "./sessions";
import { addDays, dayOf } from "./time";

export async function runCron(cron: string, env: Env, now: number) {
  await closeOrphans(env, now);
  for (const game of getGames(env)) {
    if (cron === "10 0 * * *") {
      await rollupDay(env, game.id, addDays(dayOf(now), -1), now);
    } else {
      await syncRoblox(env, game, now);
    }
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/ingest" && req.method === "POST") return handleIngest(req, env);
    if (url.pathname === "/login" && req.method === "POST") return handleLogin(req, env);
    if (url.pathname === "/logout" && req.method === "POST") return logout();
    if (url.pathname.startsWith("/api/")) {
      if (!(await isLoggedIn(req, env))) return new Response("unauthorized", { status: 401 });
      try {
        return await handleApi(req, env);
      } catch (e) {
        // Free plan used up for the day: say so instead of failing silently. It resets at midnight UTC.
        if (/daily .*limit|exceeded D1/i.test(String(e))) return new Response("quota", { status: 503 });
        throw e;
      }
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCron(controller.cron, env, Math.floor(controller.scheduledTime / 1000)));
  },
} satisfies ExportedHandler<Env>;

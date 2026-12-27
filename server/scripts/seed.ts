// Remplit la base locale (wrangler dev) avec 30 jours de faux jeu.
// Usage : node scripts/seed.ts [http://localhost:8787] [dev-key]
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://localhost:8787";
const KEY = process.argv[3] ?? "dev-key";
const GAME = "my-game";
const DAY = 86400;
const now = Math.floor(Date.now() / 1000);
const today0 = now - (now % DAY);

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const pick = <T>(xs: [T, number][]) => { let r = rnd(); for (const [x, w] of xs) { if ((r -= w) <= 0) return x; } return xs[0][0]; };
const minutes = () => Math.min(120, Math.max(0.3, Math.exp(Math.log(7) + (rnd() + rnd() + rnd() - 1.5) * 1.6)));

type Ev = Record<string, unknown>;
const byServer = new Map<string, { version: number; events: Ev[] }>();
const push = (server: string, version: number, e: Ev) => {
  const b = byServer.get(server) ?? byServer.set(server, { version, events: [] }).get(server)!;
  b.events.push(e);
};
const versionAt = (ts: number) => (ts < today0 - 20 * DAY ? 100 : ts < today0 - 8 * DAY ? 101 : 102);
const open: { server: string; start: number; end: number }[] = [];

let nextUser = 1_000_000_000;
const players: { id: number; first: number; keen: number }[] = [];
for (let d = 30; d >= 0; d--) {
  const day0 = today0 - d * DAY;
  const news = 45 + Math.floor(rnd() * 45) + (30 - d);
  for (let i = 0; i < news; i++) players.push({ id: nextUser++, first: day0, keen: rnd() });
  for (const p of players) {
    const k = Math.round((day0 - p.first) / DAY);
    const active = k === 0 ? p.first === day0 : rnd() < Math.min(0.9, (0.1 + p.keen * 0.35) * Math.pow(k, -0.75));
    if (!active) continue;
    const sessions = rnd() < 0.3 ? 2 : 1;
    for (let s = 0; s < sessions; s++) {
      const start = day0 + Math.floor((s === 0 ? rnd() : 0.5 + rnd() * 0.5) * (DAY - 3 * 3600));
      if (start > now - 120) continue;
      const end = Math.min(start + Math.round(minutes() * 60 * (1 + p.keen)), now + 7200);
      const version = versionAt(start);
      const server = `srv-${Math.floor(start / (6 * 3600))}-${Math.floor(rnd() * 4)}`;
      const device = pick<string>([["phone", 0.55], ["desktop", 0.3], ["tablet", 0.1], ["console", 0.05]]);
      const country = pick<string>([["US", 0.35], ["FR", 0.15], ["BR", 0.15], ["GB", 0.1], ["DE", 0.1], ["PH", 0.15]]);
      push(server, version, { t: "start", u: p.id, ts: start, new: k === 0 && s === 0, country });
      push(server, version, { t: "device", u: p.id, device });
      if (rnd() < 0.012 + p.keen * 0.02) {
        push(server, version, { t: "buy", u: p.id, ts: start + 60, kind: rnd() < 0.7 ? "product" : "pass", item: 1 + Math.floor(rnd() * 6), robux: pick<number>([[25, 0.3], [49, 0.3], [99, 0.2], [199, 0.12], [399, 0.08]]), id: `seed-${p.id}-${start}` });
      }
      if (end <= now) push(server, version, { t: "end", u: p.id, ts: end });
      open.push({ server, start, end });
    }
  }
}

// Heartbeats every minute for the last 7 days, per server.
const servers = new Map<string, { start: number; end: number }[]>();
for (const o of open) (servers.get(o.server) ?? servers.set(o.server, []).get(o.server)!).push(o);
for (const [server, list] of servers) {
  const from = Math.max(Math.min(...list.map((o) => o.start)), now - 7 * DAY);
  const to = Math.min(Math.max(...list.map((o) => o.end)), now);
  for (let t = from - (from % 60); t <= to; t += 60) {
    const n = list.filter((o) => o.start <= t && o.end > t).length;
    if (n > 0) push(server, versionAt(t), { t: "hb", ts: t, players: n });
  }
}

let sent = 0;
for (const [server, { version, events }] of byServer) {
  for (let i = 0; i < events.length; i += 4000) {
    const res = await fetch(`${BASE}/ingest`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-game-key": KEY },
      body: JSON.stringify({ game: GAME, server, version, sent: now, dropped: 0, events: events.slice(i, i + 4000) }),
    });
    if (res.status !== 204) throw new Error(`ingest ${res.status} ${await res.text()}`);
    sent += Math.min(4000, events.length - i);
  }
}
console.log(`${players.length} joueurs, ${sent} événements envoyés`);

// Roblox figures and benchmarks (separate tables).
const iso = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const sql: string[] = [];
const roblox: [string, number, number][] = [["playtime", 15, 3], ["d1", 0.19, 0.03], ["d7", 0.04, 0.01], ["d30", 0.012, 0.003], ["conversion", 0.006, 0.002], ["arppu", 90, 15], ["dau", 260, 60], ["ptr", 0.028, 0.006], ["qptr", 0.021, 0.004], ["impressions", 18000, 5000]];
const bench: [string, number, number][] = [["playtime", 8.85, 19], ["d1", 0.078, 0.16], ["d7", 0.005, 0.022], ["conversion", 0.005, 0.02], ["arppu", 69, 313.9], ["ptr", 0.02, 0.05]];
for (let d = 10; d >= 2; d--) {
  const day = iso(today0 - d * DAY);
  for (const [m, v, j] of roblox) sql.push(`INSERT OR REPLACE INTO roblox_daily VALUES ('${GAME}','${day}','${m}',${(v + (rnd() - 0.5) * j).toFixed(4)},'Valid',${now});`);
  if (d <= 8) for (const [m, p50, p90] of bench) {
    sql.push(`INSERT OR REPLACE INTO roblox_benchmarks VALUES ('${GAME}','${day}','${m}',50,${p50},'Simulation');`);
    sql.push(`INSERT OR REPLACE INTO roblox_benchmarks VALUES ('${GAME}','${day}','${m}',90,${p90},'Simulation');`);
  }
}
writeFileSync(".wrangler/seed-roblox.sql", sql.join("\n"));
execFileSync("npx", ["wrangler", "d1", "execute", "pouls", "--local", "--file", ".wrangler/seed-roblox.sql"], { stdio: "ignore" });
console.log(`${sql.length} lignes Roblox insérées`);

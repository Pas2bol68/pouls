// Deploys Pouls to YOUR Cloudflare account. Safe to run again: it updates the
// deployment, and a new --game is added next to the existing ones.
//
//   npm run setup -- --game my-game --name "My Game" --universe 1234567890
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { CONFIG, fail, loadSecrets, must, readJson, ROOT, saveJson, saveSecrets, wrangler } from "./lib.mjs";

const { values: a } = parseArgs({
  options: { game: { type: "string" }, name: { type: "string" }, universe: { type: "string" }, worker: { type: "string" } },
});
if (!/^[a-z0-9-]{2,40}$/.test(a.game ?? "")) fail('Give a short game id: --game my-game (lowercase letters, digits, "-").');
if (!a.name?.trim()) fail('Give the name shown on the dashboard: --name "My Game".');
if (!/^\d+$/.test(a.universe ?? "")) fail("Give the universe id (Creator Hub → your game → ⋯ → Copy Universe ID): --universe 1234567890.");

const first = !existsSync(CONFIG);
const config = readJson(first ? join(ROOT, "wrangler.jsonc") : CONFIG);
if (first) {
  config.name = a.worker ?? "pouls";
  if (!/^[a-z0-9-]{2,50}$/.test(config.name)) fail("--worker must be lowercase letters, digits and -.");
} else if (a.worker && a.worker !== config.name) fail(`This folder already deploys "${config.name}".`);

const who = wrangler("whoami");
if (!who.ok || /not authenticated/i.test(who.out + who.err)) fail("Not logged in to Cloudflare. Run: npx wrangler login");

const db = config.d1_databases[0];
if (first) {
  // Never overwrite something this folder did not create.
  if (wrangler("deployments", "list", "--name", config.name).ok) {
    fail(`Your Cloudflare account already has a Worker named "${config.name}". Pick another name with --worker my-pouls.`);
  }
  const find = () => JSON.parse(must("Listing databases", wrangler("d1", "list", "--json"))).find((d) => d.name === config.name);
  if (find()) fail(`Your Cloudflare account already has a database named "${config.name}". Pick another name with --worker my-pouls.`);
  console.log("• Creating the database");
  must("Creating the database", wrangler("d1", "create", config.name));
  const created = find();
  if (!created) fail("The database was created but could not be found.");
  db.database_name = config.name;
  db.database_id = created.uuid;
}

const games = first ? [] : JSON.parse(config.vars.GAMES);
const game = { id: a.game, name: a.name.trim(), universeId: Number(a.universe) };
const at = games.findIndex((g) => g.id === game.id);
if (at >= 0) games[at] = game; else games.push(game);
config.vars.GAMES = JSON.stringify(games);
saveJson(CONFIG, config);

const secrets = loadSecrets();
const random = (n) => randomBytes(n).toString("hex");
const gameKeys = JSON.parse(secrets.GAME_KEYS ?? "{}");
gameKeys[game.id] ??= random(24);
secrets.GAME_KEYS = JSON.stringify(gameKeys);
secrets.ROBLOX_API_KEYS ??= "{}";
secrets.USER_SALT ??= random(32); // never change it: it links returning players to their history
secrets.SESSION_SECRET ??= random(32);
secrets.DASHBOARD_PASSWORD ??= randomBytes(15).toString("base64url");
saveSecrets(secrets);

console.log("• Creating the tables");
must("Creating the tables", wrangler("d1", "migrations", "apply", "DB", "--remote", "-c", "wrangler.local.jsonc"));
console.log("• Deploying");
const deployed = wrangler("deploy", "-c", "wrangler.local.jsonc");
if (!deployed.ok && /workers\.dev/i.test(deployed.err + deployed.out)) {
  fail("Your Cloudflare account has no workers.dev address yet. Open https://dash.cloudflare.com → Workers & Pages once to choose it, then run this again.");
}
const url = must("Deploying", deployed).match(/https:\/\/[^\s]+\.workers\.dev/)?.[0];
if (!url) fail("Deployed, but the address was not found in wrangler's output.");
console.log("• Saving the secrets");
must("Saving the secrets", wrangler("secret", "bulk", ".prod-secrets.json", "-c", "wrangler.local.jsonc"));

const out = join(ROOT, "..", "roblox", "generated");
mkdirSync(out, { recursive: true });
const boot = join(out, `PoulsAnalyticsBoot.${game.id}.server.luau`);
writeFileSync(boot, `-- Script for ServerScriptService. Contains your game key: keep it on the server, never share it.
local ServerScriptService = game:GetService("ServerScriptService")
local ServerStorage = game:GetService("ServerStorage")
local Players = game:GetService("Players")
local Analytics = require(ServerScriptService:WaitForChild("PoulsAnalytics"))

-- true: Pouls remembers by itself who already came. Use it for a game without saves, or a new game.
-- false: your code calls Analytics.playerReady(player, isNew) once the save is loaded (see AGENTS.md).
local AUTO = true

Analytics.start({
	endpoint = "${url}/ingest",
	gameId = "${game.id}",
	key = "${gameKeys[game.id]}",
	-- Sends nothing from Studio unless ServerStorage has the attribute PoulsStudio = true.
	studio = ServerStorage:GetAttribute("PoulsStudio") == true,
})

if AUTO then
	Players.PlayerAdded:Connect(function(player)
		Analytics.playerReady(player)
	end)
	for _, player in Players:GetPlayers() do
		Analytics.playerReady(player)
	end
end
`, { mode: 0o600 });

console.log(`
✓ Dashboard: ${url}   (a brand-new address can take a few minutes to answer)
  Password:  in server/.prod-secrets.json, line DASHBOARD_PASSWORD
  Next 1:    install the scripts in Studio; the startup script is roblox/generated/PoulsAnalyticsBoot.${game.id}.server.luau
  Next 2:    npm run roblox-key   (optional: Play Through Rate and genre benchmarks)`);

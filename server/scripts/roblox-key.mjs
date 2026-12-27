// Stores a Roblox Open Cloud key, after checking it can read each game's analytics.
// Run it in your own terminal: the key is typed hidden and never printed.
//
//   npm run roblox-key                    every game
//   npm run roblox-key -- --game my-game  one game (e.g. a game owned by a group)
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { CONFIG, fail, loadSecrets, must, readJson, saveSecrets, wrangler } from "./lib.mjs";

const { values: a } = parseArgs({ options: { game: { type: "string" } } });
if (!existsSync(CONFIG)) fail("Run npm run setup first.");
const all = JSON.parse(readJson(CONFIG).vars.GAMES);
const games = a.game ? all.filter((g) => g.id === a.game) : all;
if (!games.length) fail(`Unknown game "${a.game}". Known: ${all.map((g) => g.id).join(", ")}`);

async function readKey() {
  const input = process.stdin;
  let key = "";
  input.setEncoding("utf8");
  if (!input.isTTY) {
    for await (const chunk of input) key += chunk;
    return key.trim();
  }
  process.stdout.write("Paste the key, then press Enter (nothing is shown): ");
  input.setRawMode(true);
  for await (const chunk of input) {
    for (const c of chunk) {
      if (c === "\u0003") process.exit(130);
      if (c === "\r" || c === "\n") {
        input.setRawMode(false);
        process.stdout.write("\n");
        return key.trim();
      }
      key = c === "\u007f" ? key.slice(0, -1) : key + c;
    }
  }
  return key.trim();
}

const key = (await readKey()).replace(/\u001b\[20[01]~/g, "");
if (key.length < 20 || /\s/.test(key)) fail("That does not look like an API key.");

const day = 86400000;
const end = new Date(Math.floor(Date.now() / day) * day);
const accepted = [];
for (const g of games) {
  const res = await fetch(`https://apis.roblox.com/analytics-query-api/v1/universes/${g.universeId}/metrics`, {
    method: "POST",
    headers: { "x-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ metric: "DailyActiveUsers", granularity: "OneDay", startTime: new Date(end - 3 * day).toISOString(), endTime: end.toISOString() }),
  });
  if (res.ok) {
    accepted.push(g);
    console.log(`✓ ${g.name}`);
  } else {
    console.log(`✗ ${g.name}: Roblox answered ${res.status}. ${res.status === 401 || res.status === 403
      ? "Check that the key has universe-analytics → read, includes this game, and was created by its owner (for a group game, create it from the group)."
      : "Try again later."}`);
  }
}
if (!accepted.length) fail("Key not saved.");

const secrets = loadSecrets();
const keys = JSON.parse(secrets.ROBLOX_API_KEYS ?? "{}");
for (const g of accepted) keys[g.id] = key;
secrets.ROBLOX_API_KEYS = JSON.stringify(keys);
saveSecrets(secrets);
must("Saving the key", wrangler("secret", "bulk", ".prod-secrets.json", "-c", "wrangler.local.jsonc"));
console.log("Saved. Roblox figures refresh every 6 hours.");
if (accepted.length < games.length) process.exitCode = 1;

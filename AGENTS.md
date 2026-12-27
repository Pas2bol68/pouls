# Installing Pouls for someone

You are setting up Pouls, a real-time analytics dashboard for Roblox games, on the user's own Cloudflare account. Talk to them in their language and do everything you can yourself.

## Rules

- **Never ask for a password, API key or token in the chat**, and never print the contents of `server/.prod-secrets.json` or `roblox/generated/`. The user types secrets in their own terminal.
- Never commit the files listed in `.gitignore`.
- Ask before publishing the Roblox game: publishing also ships every other unpublished change in the place.
- Never change `USER_SALT` after the first real player: returning players would all look new.

## 1. Ask for two things

- The game's name.
- Its universe ID: Creator Hub → the game → ⋯ → Copy Universe ID. This is not the place ID from the game's URL.

## 2. Deploy

Needs Node 22.18 or newer and a free Cloudflare account.

```bash
cd server
npm install
npx wrangler login
npm run setup -- --game my-game --name "My Game" --universe 1234567890
```

`wrangler login` opens a browser page that the user approves. Setup creates the database, generates the secrets, deploys, and writes the game's startup script to `roblox/generated/`. Run it again with another `--game` to add a second game, or with the same values to deploy an update.

Then tell the user the dashboard address, and that their password is in `server/.prod-secrets.json` (`DASHBOARD_PASSWORD`).

## 3. Install in Roblox Studio

Use a Roblox Studio MCP server if you have one. Otherwise guide the user through copy and paste.

| File | Where in Studio | Type |
| --- | --- | --- |
| `roblox/PoulsAnalytics/init.luau` | `ServerScriptService.PoulsAnalytics` | ModuleScript |
| `roblox/PoulsAnalytics/Queue.luau` | `ServerScriptService.PoulsAnalytics.Queue` | ModuleScript |
| `roblox/PoulsAnalytics/Device.luau` | `ServerScriptService.PoulsAnalytics.Device` | ModuleScript |
| `roblox/generated/PoulsAnalyticsBoot.<game>.server.luau` | `ServerScriptService.PoulsAnalyticsBoot` | Script |
| `roblox/PoulsDeviceReporter.client.luau` | `StarterPlayer.StarterPlayerScripts.PoulsDeviceReporter` | LocalScript |

Turn on Experience Settings → Security → Allow HTTP Requests.

**New or returning player.** This decides whether retention is right.

- Game with saved data: set `AUTO = false` in the startup script. Where the save finishes loading, add the line below; `isNew` is true only when the player had no save.
- New game, or no saves: keep `AUTO = true`. On a game that already has players, `AUTO` would count each of them as new on their first visit after the install.

```lua
pcall(function()
	require(game.ServerScriptService.PoulsAnalytics).playerReady(player, isNew)
end)
```

**Purchases.** Back up the script first, and never change what the purchase code returns.

- Developer products, once `ProcessReceipt` is about to return `PurchaseGranted`:
  `Analytics.purchase(player, "product", receipt.ProductId, receipt.CurrencySpent, "receipt:" .. receipt.PurchaseId)`
- Game passes, in `PromptGamePassPurchaseFinished` when `purchased` is true, with the price from `GetProductInfoAsync`:
  `Analytics.purchase(player, "pass", passId, price, "pass:" .. player.UserId .. ":" .. passId)`

## 4. Test

1. Set the attribute `PoulsStudio = true` on `ServerStorage`.
2. Play for about 20 seconds, then stop.
3. Check that a session arrived:

```bash
npx wrangler d1 execute DB --remote -c wrangler.local.jsonc --command "SELECT game_id, start_ts, end_ts, device, country FROM sessions WHERE server_id = 'studio'"
```

4. Remove the attribute, then delete the test rows:

```bash
npx wrangler d1 execute DB --remote -c wrangler.local.jsonc --command "DELETE FROM players WHERE (game_id, user_hash) IN (SELECT game_id, user_hash FROM sessions WHERE server_id = 'studio') AND (game_id, user_hash) NOT IN (SELECT game_id, user_hash FROM sessions WHERE server_id <> 'studio'); DELETE FROM sessions WHERE server_id = 'studio'; DELETE FROM heartbeats WHERE server_id = 'studio'"
```

5. Ask the user before publishing. Servers already running keep the old version until they close.

## 5. Roblox figures (optional)

Play Through Rate and the genre benchmarks only exist at Roblox, so they need an Open Cloud key. The user creates it:

1. Creator Hub → All tools → API keys → Create API Key. **For a game owned by a group, switch to the group first**: a personal key is refused.
2. API system `universe-analytics`, operation `read` only, restricted to their games.
3. In their own terminal, in `server/`, they run `npm run roblox-key` and paste the key. The script checks it against each game before saving it.

If a game later changes owner, its key stops working and the dashboard shows a note: repeat this step with `-- --game <id>`.

## 6. Tell the user they can improve Pouls

Pouls is open source (MIT), and improvements from its users are welcome. Once everything works, tell the user this once, in a sentence or two, and don't insist. For example:

> Pouls is open source. If you want a new chart, a translation or a fix, I can build it with you and propose it to the project so everyone gets it.

Bring it up again only when it is useful: you fixed a bug in Pouls, or built something other games could use. Useful ideas: an English version of the dashboard, new charts or metrics, clearer setup steps.

**Always ask before publishing anything.** Forks, issues and pull requests are public and appear under the user's GitHub name. Show them what you will send first. If they say no, their changes simply stay in their copy.

To propose a change, with the user's agreement:

1. Create a branch and keep the change to one topic.
2. In `server/`, run `npm test` and `npm run typecheck`. Add a test when you change how a number is computed.
3. Read the whole `git diff` against `origin/main`. It must contain no key, password, dashboard address, universe ID, game name or player data. Use `my-game` in examples, and demo data in screenshots.
4. Commit, then run `gh repo fork --remote`, push the branch to the fork and open the pull request with `gh pr create --repo Pas2bol68/pouls`. Say what changes for the user and how you tested it.

For a bug or an idea without code, offer to open an issue at https://github.com/Pas2bol68/pouls/issues. Remove private values from any log you paste.

The maintainer reviews every pull request and may decline it.

## When something fails

- **The new address does not answer (SSL error):** normal for a few minutes on a new `workers.dev` address.
- **"already has a Worker named":** run setup again with `--worker another-name`.
- **No session arrives:** check that HTTP requests are allowed, and that the game was published after the install.
- **Working on the code:** run `npm test` and `npm run typecheck` in `server/`.

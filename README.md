# Pouls

**Real-time analytics for your Roblox games, on your own free Cloudflare account.**

Roblox's own playtime and retention figures arrive late. Pouls records each session as it happens, so you can see today's numbers today.

*🇫🇷 [Lire en français](#-en-français)*

![The Pouls dashboard, with demo data](docs/dashboard.png)

## Install it with your AI agent

Open Claude Code, Codex, Cursor or any coding agent and paste:

```text
Clone https://github.com/Pas2bol68/pouls and set it up for my Roblox game by following AGENTS.md.
```

The agent deploys the dashboard, generates your keys and walks you through the Studio install. You need:

- [Node.js](https://nodejs.org) 22.18 or newer
- a free [Cloudflare](https://dash.cloudflare.com/sign-up) account
- your game open in Roblox Studio

Prefer to do it by hand? [AGENTS.md](AGENTS.md) has every step.

## What you get

| Metric | What it measures |
| --- | --- |
| Average playtime | Minutes played per active player per day |
| D1 and D7 retention | Share of new players who come back 1 or 7 days later |
| Payer conversion | Share of the day's players who bought something |
| ARPPU | Robux spent per paying player |
| Active players | Players of the day, plus who is online right now |
| Play Through Rate | Roblox's own figure (optional key) |

See each one for yesterday, today so far, 7 days or 30 days. Click a card for its history, with your game updates marked on the chart, and its tables:

- retention cohorts from D1 to D30, filtered by device or country
- retention by game version, to see whether an update helped
- how long new players stay in their first session
- playtime, conversion and Robux per cohort
- players online by hour and day

![Retention cohorts, with demo data](docs/cohorts.png)

With an optional Roblox key, Pouls also compares your game to the median and top 10% of its genre. Roblox's figures are shown beside yours and never replace them.

You can follow several games on one dashboard. It is **in French for now**; the text lives in `server/public/` and `server/src/notes.ts`, and translations are welcome.

## Try the demo

This runs on your computer with fake data. No account needed.

```bash
git clone https://github.com/Pas2bol68/pouls
cd pouls/server
npm install
cp .dev.vars.example .dev.vars
npm run demo
```

In a second terminal, also in `pouls/server`:

```bash
npm run demo:data
```

Open http://localhost:8787 and sign in with the password `dev`.

## How it works

```text
Roblox game server  ──every minute──▶  Cloudflare Worker  ──▶  D1 database
                                              │
Roblox analytics API  ──every 6 hours──▶──────┤
                                              ▼
                                       Your dashboard
```

A server script in your game records when players join, leave and buy, then sends it in batches. If a send fails, it tries again later.

| Folder | Contents |
| --- | --- |
| `roblox/` | Scripts to put in your game |
| `server/src/` | The Worker: receiving events, computing metrics, syncing with Roblox |
| `server/public/` | The dashboard |
| `server/scripts/` | Setup, Roblox key and demo data |

## Privacy and security

- Everything is stored in your Cloudflare account. Nothing is sent to the author of Pouls.
- Stored per player: a keyed hash of the user ID (never the ID or the name), session times, country, device type and purchases.
- The dashboard is protected by a password, and "Droit à l'oubli" erases one player's data.
- Your keys stay in `server/.prod-secrets.json` and `roblox/generated/`, which Git ignores. Never share those files.
- You are responsible for following Roblox's rules and your local privacy law.

## Good to know

- **D7 needs a week.** Pouls only counts from the day you install it.
- **Days are in UTC**, and definitions can differ slightly from Roblox's.
- **Cost:** a small game should fit in Cloudflare's free plan. A busy game can exceed its daily limits and then needs the paid Workers plan.
- **Updating:** run `git pull`, then `npm install` and the same `npm run setup` command again. If the files in `roblox/` changed, copy them into Studio too.

## Contributing

Pouls gets better with its users: an English dashboard, new charts, fixes. Ask your agent to build your idea and propose it here; [AGENTS.md](AGENTS.md) explains how. You can also open an [issue](https://github.com/Pas2bol68/pouls/issues) for a bug or an idea.

Before sending a pull request, run this in `server/`:

```bash
npm test
npm run typecheck
```

## 🇫🇷 En français

Pouls affiche les stats de tes jeux Roblox en temps réel : temps de jeu, rétention D1 et D7, joueurs payeurs, Robux par payeur et joueurs en ligne. Tout tourne sur ton propre compte Cloudflare gratuit, et personne d'autre ne reçoit tes données.

Pour l'installer, ouvre ton agent (Claude Code, Codex, Cursor…) et colle :

```text
Clone https://github.com/Pas2bol68/pouls et installe-le pour mon jeu Roblox en suivant AGENTS.md.
```

Il te faut Node.js 22.18 ou plus récent, un compte Cloudflare gratuit et ton jeu ouvert dans Roblox Studio. L'agent s'occupe du reste et te guide.

## License

[MIT](LICENSE): free to use, change and share. Pouls is not affiliated with Roblox or Cloudflare.

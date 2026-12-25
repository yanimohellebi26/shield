# SHIELD

**Play in the browser: https://shield-game-five.vercel.app** (nothing to install; French by default, English in the top-right corner).
The free game server sleeps when idle: the first online table of the day can take about a minute to open.

SHIELD is a card-combat and bluff game for 2 to 8 players, played with a 52-card deck plus two jokers
(two decks from 5 players).
Each player has two face-up life cards and one face-down shield that even its owner cannot see.
On your turn you announce an action first, then draw the card that resolves it: attack, charge a hidden card for
a later attack, or replace your shield or an opponent's. This repository is the web adaptation of a house game:
the full rules are in [`SHIELD_REGLES.md`](SHIELD_REGLES.md) (section 14 lists the decisions in force).

![An attack blocked by a shield](docs/screenshots/duel-desktop.jpg)

![Six-player game on desktop](docs/screenshots/table-desktop.jpg)

| Lobby | Phone (portrait) |
|---|---|
| ![Lobby](docs/screenshots/lobby.jpg) | <img src="docs/screenshots/table-phone.jpg" alt="Five-player game on a phone" width="260"> |

## An opponent that learned by playing

The "Hard" level is a neural network trained by reinforcement learning (PPO in self-play), with no example of human play.
The rules were written again in C++ for training, and tests check that they give the same games as the TypeScript engine.
The trained network runs in the browser and only sees what a player at the table may know.

Share of games it wins alone at a table of hand-written bots, with the 95 % interval. `hard` was the hardest level before
it, and still plays when the network cannot be downloaded:

| Players | Average player | against `normal` bots | against `hard` bots |
|---|---|---|---|
| 2 | 50 % | 61.0 % [60.5 ; 61.6] | 59.4 % [58.9 ; 60.0] |
| 4 | 25 % | 40.0 % [39.5 ; 40.4] | 59.8 % [59.3 ; 60.3] |
| 8 | 12.5 % | 28.0 % [27.8 ; 28.3] | 47.7 % [47.4 ; 48.1] |

These rows are one training run. Four more, identical but for the seed, agree within about 2 points, except with 8 players
against `hard`: 47.6 to 58.7 %. Luck weighs a lot in SHIELD: a player that moves at random still wins 11.8 % of duels against `hard`. This is ongoing
coursework: with 4 players, an agent trained only to beat it wins 28.4 % of games instead of 25 %. The method,
the full tables and the known limits are in [`ml/README.md`](ml/README.md); a report in French is in
[`docs/RAPPORT_RL.md`](docs/RAPPORT_RL.md).

## What is in it

- **Rules engine** in pure TypeScript (`packages/engine`): deterministic with a seeded RNG, no UI or network code.
  The same engine runs in the browser for games against the computer and on the server for online tables.
- **Hidden information handled on the server.** `viewFor(state, player)` redacts what a player may not know
  (face-down shields, charges); secret cards never leave the server. The bot only sees that public view.
- **Online tables** (Colyseus): 5-letter table codes, 2 to 8 seats, bots fill empty seats and play for absent people,
  a reload or a network drop gets the same seat back, late joiners take a seat in the next game, chat.
- **Attacks staged as duels.** The attacker's cards turn over one by one and add up, then become a weapon chosen by the
  total, from a dagger to a war hammer; the target raises a wooden shield with their own coat of arms, which holds,
  splinters, or breaks when they are out. This only shows the result: the rules and the server decide it.
- **Odds while aiming**: the chance of beating each shield, from public information only (`attackOdds` in the engine).
  A test compares them with 12,000 simulated attacks and requires a gap under 3.5 points.
- **3D table** with React Three Fiber, with a portrait layout for phones. Animations run on real time and skip ahead when a
  device is too slow; the picture resolution drops by itself on weak graphics hardware.
- **Game records**, to study how people play: with the agreement of its human players, a game is saved as its
  seed and list of commands. Online games are recorded by the server; games played in the browser are sent to it and
  replayed with the engine before they are stored. Names are never stored, the box in the lobby is unticked by default,
  and one refusal at a table is enough to keep nothing (see [`docs/DATASET.md`](docs/DATASET.md)).
- **Quick game**: strangers share an open table of 4 that starts by itself within 20 seconds, with bots in the empty seats.
  A running game is closed to newcomers, turns are shorter, and players only exchange ready-made reactions.
- **Guided first game**: short tips about what is on the table, in place of a rules page. It never blocks a move.
- **Three computer levels** that see the same public view: easy and normal are written by hand, hard is the trained agent above.
- **Invitation links** (`?table=ABCDE`), a visible turn clock, results kept in the browser, installable on a phone.
- **Balance study** by simulation of thousands of bot games (see [`docs/EQUILIBRAGE.md`](docs/EQUILIBRAGE.md)), which chose
  the current rule variants.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Vercel)"]
    UI["React UI<br/>lobby, action bar, log"] -->|command| Store["Zustand store<br/>event queue"]
    Store --> Director["director.ts<br/>events to animations"]
    Director --> Scene["React Three Fiber<br/>table and cards"]
    Store -.->|game vs computer| EngineL["@shield/engine"]
  end
  subgraph Server["Game server (Render)"]
    Room["ShieldRoom<br/>one per table"] --> EngineS["@shield/engine<br/>apply, legalCommands, viewFor"]
    Room --> Bot["chooseBotCommand<br/>bots and absent players"]
    Api["POST /api/games"] --> Replay["replayRecord"]
  end
  Store -->|"WebSocket: command"| Room
  Room -->|"events + own view + legal moves"| Store
  Store -.->|finished local game| Api
  Room --> Blob[("Vercel Blob<br/>game records")]
  Replay --> Blob
```

A move follows one path: UI action, then `store.send(cmd)`, then the engine's `apply` (in the browser for local games, on
the server online), which returns events; the director plays each event as an animation before the new view is shown.
The UI never decides what is legal: it reads the allowed moves from the engine (`legalCommands`).

## Run

Node 22.

```bash
npm install
npm run dev        # http://localhost:5173
npm run server     # game server for online tables, ws://localhost:2567
npm run typecheck
npm run build
```

Dev URL switches: `?autoplay` (your seat plays itself), `?speed=3`, `?off=bloom,bursts,shadows` (isolate rendering cost).

## Tests

```bash
npm test           # Vitest: rules engine (packages/engine/test) + server integration with two clients (apps/server/test)
npm run e2e        # Playwright, starts its own dev and game servers, needs Google Chrome
npm run balance -w @shield/engine   # balance simulations, see docs/EQUILIBRAGE.md
cd ml && PYTHONPATH=. python -m pytest -q tests   # training code, needs g++ and ml/requirements.txt
```

`npm run e2e` covers: no-stall robustness (8 players on desktop, 4× slower CPU, phone), render budget, a two-browser
online game with a mid-game reload, the lobby (server wake-up, refusing the recording), a browser without WebGL, and joker rendering. It renders with SwiftShader (no GPU) and uses timing
thresholds, so run it on an otherwise idle machine. To check the deployed site instead:
`cd apps/web && npx playwright test -c playwright.live.config.ts online`.

GitHub Actions (`.github/workflows/ci.yml`) runs the typecheck, `npm test`, the build and the `ml/` tests on every push to
`master` and on pull requests.

## Layout

- `packages/engine` — pure TypeScript rules: setup, legal commands, actions, hidden-information views, bot, game records.
- `apps/server` — Colyseus game server: online tables, authoritative engine, per-player views, reconnection, record upload.
- `apps/web` — React + Vite + React Three Fiber table.
  - `src/game/store.ts` — local game loop (you vs bots), event queue.
  - `src/game/director.ts` — turns engine events into card animations, popups and effects.
  - `src/game/layout.ts` — table/seat geometry for 2–8 players (landscape and portrait).
  - `src/three/*` — 3D scene, cards, table, effects. `src/ui/*` — HUD, lobby, projected labels.
- `ml/` — reinforcement learning: C++ training engine, PPO, evaluation, results.
- `tools/` — card import, dataset download.

## Design

Figma: https://www.figma.com/design/masO0QdiVxnEvMhdrAxvfy — foundations (colour variables, type), card system (faces, back, value medallion), Seat and Opponent Tile components, desktop 8-player table and phone layout.

Card faces: Adrian Kennard's CC0 SVG deck, recoloured by `tools/import-cards.mjs`. The card back, felt, wood and leather
are images in `apps/web/public/cards`, with drawn fallbacks in `apps/web/src/three/textures.ts`. Third-party assets and
their licences are listed in [`CREDITS.md`](CREDITS.md).

## Licence

Code under the [MIT licence](LICENSE). Third-party assets keep their own licences (see `CREDITS.md`).

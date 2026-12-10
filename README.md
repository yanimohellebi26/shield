# SHIELD

Web adaptation of the SHIELD card-combat game (2–8 players). Rules: `SHIELD_REGLES.md`. Plan: `SHIELD_WEB_PLAN.md`.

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
```

`npm run e2e` covers: no-stall robustness (8 players on desktop, 4× slower CPU, phone), render budget, a two-browser
online game with a mid-game reload, and joker rendering. It renders with SwiftShader (no GPU) and uses timing
thresholds, so run it on an otherwise idle machine. To check the deployed site instead:
`cd apps/web && npx playwright test -c playwright.live.config.ts online`.

## Layout

- `packages/engine` — pure TypeScript rules: setup, legal commands, actions, hidden-information views, bot. No UI/network code.
- `apps/server` — Colyseus game server: online tables (5-letter codes, 2–8 seats, bots fill empty seats), authoritative engine, per-player views, reconnection.
- `apps/web` — React + Vite + React Three Fiber table.
  - `src/game/store.ts` — local game loop (you vs bots), event queue.
  - `src/game/director.ts` — turns engine events into card animations, popups and effects.
  - `src/game/layout.ts` — table/seat geometry for 2–8 players (landscape and portrait).
  - `src/three/*` — 3D scene, cards, table, effects. `src/ui/*` — HUD, lobby, projected labels.

## Design

Figma: https://www.figma.com/design/masO0QdiVxnEvMhdrAxvfy — foundations (colour variables, type), card system (faces, back, value medallion), Seat and Opponent Tile components, desktop 8-player table and phone layout.

Card faces: Adrian Kennard's CC0 SVG deck, recoloured by `tools/import-cards.mjs` (see `CREDITS.md`). The SHIELD back is drawn in code (`apps/web/src/three/textures.ts`).

import { apply, createGame, legalCommands } from '../src/engine';
import { viewFor } from '../src/view';
import type { GameEvent, GameState, RuleOptions } from '../src/types';
import { STRATEGIES } from './strategies';

/** Shared by the simulations: seeded games between bots, and 95 % confidence intervals. */
export const GAMES = Number(process.env.GAMES ?? 10_000);
/** Game number g of every measure uses seed SEED + g, so any game can be replayed. */
export const SEED = 1000;

export interface GameResult {
  turns: number;
  /** 0 = the first player won. */
  winnerSeatFromFirst: number;
  winnerSeat: number;
  actions: Record<string, number>;
  attacks: number;
  blocked: number;
  damage: number;
  reshuffles: number;
  stalled: boolean;
}

interface Watch {
  start?: (s: GameState) => void;
  event?: (e: GameEvent) => void;
}

/** Bot randomness: mulberry32, separate from the engine's own generator (deck, first player). */
function random(seed: number) {
  let a = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * One game; `seats` names a strategy per seat. As in the real game, bots replace their life only
 * on their own turn, although the rules allow it at any time.
 */
export function play(seats: string[], seed: number, rules: Partial<RuleOptions> = {}, watch: Watch = {}): GameResult {
  const n = seats.length;
  let s = createGame({ players: seats.map((_, i) => ({ id: `p${i}`, name: `P${i}` })), seed, rules });
  watch.start?.(s);
  const first = s.current;
  const r = random(seed);
  const res: GameResult = { turns: 0, winnerSeatFromFirst: -1, winnerSeat: -1, actions: {}, attacks: 0, blocked: 0, damage: 0, reshuffles: 0, stalled: false };
  for (let step = 0; step < 5000 && s.phase !== 'over'; step++) {
    const i = s.current;
    const id = s.players[i]!.id;
    const cmd = STRATEGIES[seats[i]!]!(viewFor(s, id), legalCommands(s, id), r);
    if (cmd.type === 'act') res.actions[cmd.action.type] = (res.actions[cmd.action.type] ?? 0) + 1;
    const out = apply(s, id, cmd);
    for (const e of out.events) {
      watch.event?.(e);
      if (e.type === 'attack') {
        res.attacks++;
        res.damage += e.damage;
        if (e.damage === 0) res.blocked++;
      } else if (e.type === 'reshuffle') res.reshuffles++;
    }
    s = out.state;
  }
  res.turns = s.turn;
  res.stalled = s.phase !== 'over';
  if (s.winner) {
    res.winnerSeat = s.players.findIndex((p) => p.id === s.winner);
    res.winnerSeatFromFirst = (res.winnerSeat - first + n) % n;
  }
  return res;
}

export const games = (one: (g: number, seed: number) => GameResult) => Array.from({ length: GAMES }, (_, g) => one(g, SEED + g));

/**
 * Sum of x / sum of y over games, with its 95 % interval. Games are the independent unit, not the
 * actions inside them (delta method). With y = 1 this is an ordinary proportion.
 */
export function ratio(xs: number[], ys: number[] = xs.map(() => 1)) {
  const y = ys.reduce((a, b) => a + b, 0);
  const r = xs.reduce((a, b) => a + b, 0) / y;
  const ci = (1.96 * Math.sqrt(xs.reduce((a, x, i) => a + (x - r * ys[i]!) ** 2, 0))) / y;
  return { r, ci };
}
export const pct = ({ r, ci }: { r: number; ci: number }) => `${(100 * r).toFixed(1)} % ± ${(100 * ci).toFixed(1)}`;
export const quantile = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * p)]!;
export const firstPlayer = (rs: GameResult[]) => ratio(rs.map((x) => (x.winnerSeatFromFirst === 0 ? 1 : 0)));

export function print(title: string, lines: string[]) {
  console.log(`\n### ${title} (${GAMES} games per measure, seeds ${SEED} to ${SEED + GAMES - 1})\n${lines.map((l) => `- ${l}`).join('\n')}\n`);
}

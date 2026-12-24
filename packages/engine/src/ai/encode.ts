import { decksFor, fullDeck } from '../cards';
import type { Card, Command } from '../types';
import { isHidden, type GameView } from '../view';

/**
 * What the trained agent sees: the numbers it was trained on (ml/engine/shield.cpp, `observe`), computed from
 * the same public view as every other bot. test/agent.test.ts compares both on recorded positions.
 */
export const GLOBAL = 36;
export const PER_OPPONENT = 16;
export const OPPONENTS = 7;
export const OBSERVATION = GLOBAL + PER_OPPONENT * OPPONENTS;
export const ACTIONS = 20;

/** Number of a command in the agent's output. Opponents are counted from the seat after ours. */
export function actionIndex(view: GameView, cmd: Command): number {
  if (cmd.type === 'lifeSwap') return 16;
  if (cmd.type === 'acceptLife') return 17;
  if (cmd.type === 'declineLife') return 18;
  const a = cmd.action;
  if (a.type === 'charge') return 14;
  if (a.type === 'shieldSelf') return 15;
  if (a.type === 'pass') return 19;
  const n = view.players.length;
  const seat = (id: string | null) => view.players.findIndex((p) => p.id === id);
  return (a.type === 'attack' ? 0 : 7) + ((seat(a.target) - seat(view.viewer) - 1 + n) % n);
}

export function encode(view: GameView): Float32Array {
  const o = new Float32Array(OBSERVATION);
  const n = view.players.length;
  const at = view.players.findIndex((p) => p.id === view.viewer);
  const me = view.players[at]!;

  // Unseen cards, by value; an unrevealed joker counts as the next one to come up.
  const seen = new Set<string>();
  const see = (c: Card) => seen.add(c.id);
  view.discard.forEach(see);
  for (const p of view.players) {
    p.life.forEach(see);
    if (p.shield && !isHidden(p.shield)) see(p.shield);
  }
  const one = new Array<number>(21).fill(0);
  let unseen = 0;
  for (const c of fullDeck(decksFor(n))) {
    if (seen.has(c.id)) continue;
    unseen++;
    one[c.joker ? view.nextJoker : c.rank]!++;
  }
  for (let v = 0; v <= 20; v++) one[v]! /= Math.max(1, unseen);

  /** Shield value: -1 hidden, -2 own joker not revealed yet. */
  const shield = (i: number) => {
    const s = view.players[i]!.shield;
    return !s || isHidden(s) ? -1 : s.rank < 0 ? -2 : s.rank;
  };
  const sums: number[][] = [[1]];
  const total = (k: number) => {
    while (sums.length <= k) {
      const a = sums[sums.length - 1]!;
      const b = new Array<number>(a.length + 20).fill(0);
      a.forEach((w, x) => {
        if (w > 0) for (let v = 0; v <= 20; v++) if (one[v]! > 0) b[x + v]! += w * one[v]!;
      });
      sums.push(b);
    }
    return sums[k]!;
  };
  const canDraw = view.deckCount + view.discard.length > 0 ? 1 : 0;
  const odds = (from: number, to: number) => {
    let pierce = 0;
    let kill = 0;
    let damage = 0;
    if (unseen > 0) {
      const a = total(view.players[from]!.chargeCount + canDraw);
      const s = shield(to);
      const hp = view.players[to]!.hp;
      for (let v = 0; v <= 20; v++) {
        const q = s >= 0 ? (v === s ? 1 : 0) : one[v]!;
        if (q === 0) continue;
        for (let x = v + 1; x < a.length; x++) {
          const w = a[x]! * q;
          pierce += w;
          damage += w * (x - v);
          if (x - v >= hp) kill += w;
        }
      }
    }
    return { pierce, kill, damage };
  };

  const s = shield(at);
  const offer = view.phase === 'lifeOffer';
  o[0] = me.hp / 20;
  o[1] = +(me.hp <= 5);
  o[2] = +(me.hp === 1);
  o[3] = +me.lifeSwapUsed;
  o[4] = +(s !== -1);
  o[5] = (s === -2 ? view.nextJoker : Math.max(0, s)) / 20;
  o[6] = +(!!me.shield && !isHidden(me.shield) && !me.shieldPrivate);
  o[7] = +(s === -2);
  o[8] = me.chargeCount / 4;
  o[9] = +(me.chargeCount === 0);
  o[10] = +offer;
  o[11] = offer ? (view.lifeOffer?.rank ?? 0) / 20 : 0;
  o[12] = +(view.nextJoker === 20);
  o[13] = view.deckCount / 54;
  o[14] = view.discard.length / 54;
  o[15] = view.players.filter((p) => !p.eliminated).length / 8;
  o[16] = n / 8;
  o[17] = Math.min(view.turn, 100) / 50;
  for (let v = 1; v <= 13; v++) o[17 + v] = one[v]! * 4;
  o[31] = (one[0]! + one[20]!) * 4;
  o[32] = one.reduce((m, w, v) => m + v * w, 0) / 10;
  o[33] = unseen / 54;
  o[34] = +(n === 2);
  o[35] = +(n > 4);
  let order = 0;
  for (let j = 0; j < n - 1; j++) {
    const t = (at + 1 + j) % n;
    const p = view.players[t]!;
    if (p.eliminated) continue;
    order++;
    const mine = odds(at, t);
    const theirs = odds(t, at);
    const st = shield(t);
    o.set(
      [1, p.hp / 20, +(p.hp <= 5), +p.lifeSwapUsed, +(st !== -1), Math.max(0, st) / 20, p.chargeCount / 4, +(p.chargeCount === 0), order / 8, +(order === 1),
        mine.pierce, mine.kill, mine.damage / 10, theirs.pierce, theirs.kill, theirs.damage / 10],
      GLOBAL + j * PER_OPPONENT,
    );
  }
  return o;
}

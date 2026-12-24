import { decksFor, fullDeck } from './cards';
import { isHidden, type GameView } from './view';
import type { Card } from './types';

export interface AttackOdds {
  /** Chance that the attack beats the shield, 0..1. */
  pierce: number;
  /** Chance that it takes the target's last HP, 0..1. */
  kill: number;
  /** Average damage, misses included. */
  damage: number;
}

/** Values that an unseen card may take, with their weights. An unrevealed joker counts as the next one to come up. */
function unseenValues(view: GameView): Map<number, number> {
  const seen = new Set<string>();
  const see = (c: Card | null | undefined) => c && seen.add(c.id);
  view.discard.forEach(see);
  for (const p of view.players) {
    p.life.forEach(see);
    if (p.shield && !isHidden(p.shield)) see(p.shield);
  }
  const weights = new Map<number, number>();
  const add = (v: number, w: number) => weights.set(v, (weights.get(v) ?? 0) + w);
  let total = 0;
  for (const c of fullDeck(decksFor(view.players.length))) {
    if (seen.has(c.id)) continue;
    total++;
    add(c.joker ? (view.nextJoker ?? 20) : c.rank, 1);
  }
  for (const [v, w] of weights) weights.set(v, w / total);
  return weights;
}

function convolve(a: Map<number, number>, b: Map<number, number>): Map<number, number> {
  const out = new Map<number, number>();
  for (const [x, p] of a) for (const [y, q] of b) out.set(x + y, (out.get(x + y) ?? 0) + p * q);
  return out;
}

/**
 * Odds of an attack by the viewer on `target`, from what the viewer may know and nothing else: cards
 * in the discard pile, life cards, visible shields and the size of the charge. Hidden cards are
 * treated as independent draws among the unseen ones, which stays within 3.5 points of the real outcomes (test/odds.test.ts).
 */
export function attackOdds(view: GameView, target: string): AttackOdds | null {
  const me = view.players.find((p) => p.id === view.viewer);
  const t = view.players.find((p) => p.id === target);
  if (!me || !t || !t.shield || t.eliminated) return null;
  const one = unseenValues(view);
  if (one.size === 0) return null;
  const draws = me.chargeCount + (view.deckCount + view.discard.length > 0 ? 1 : 0);
  let attack = new Map([[0, 1]]);
  for (let i = 0; i < draws; i++) attack = convolve(attack, one);
  // A shield whose joker value is still unknown (rank below 0) is a hidden shield.
  const shield = isHidden(t.shield) || t.shield.rank < 0 ? one : new Map([[t.shield.rank, 1]]);
  const odds: AttackOdds = { pierce: 0, kill: 0, damage: 0 };
  for (const [a, p] of attack) {
    for (const [s, q] of shield) {
      if (a <= s) continue;
      odds.pierce += p * q;
      odds.damage += p * q * (a - s);
      if (a - s >= t.hp) odds.kill += p * q;
    }
  }
  return odds;
}

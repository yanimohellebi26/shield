import { describe, expect, it } from 'vitest';
import { apply, attackOdds, createGame, viewFor, type GameState } from '../src';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
const other = (s: GameState) => s.players.find((_, i) => i !== s.current)!;

describe('attackOdds', () => {
  it('is certain against a visible 0 and impossible against an unbeatable shield', () => {
    const s = createGame({ players: players(2), seed: 3 });
    const me = s.players[s.current]!.id;
    const t = other(s);
    t.shieldRevealed = true;
    t.shield = { id: 'x', suit: 'S', rank: 20 };
    expect(attackOdds(viewFor(s, me), t.id)!.pierce).toBe(0);
    t.shield = { id: 'x', suit: 'S', rank: 0 };
    expect(attackOdds(viewFor(s, me), t.id)!.pierce).toBeGreaterThan(0.95);
  });

  it('does not depend on what is hidden from the viewer', () => {
    const s = createGame({ players: players(3), seed: 9 });
    const me = s.players[s.current]!.id;
    const t = other(s);
    const before = attackOdds(viewFor(s, me), t.id);
    // Swap the target's hidden shield with a card of the deck: the viewer cannot tell.
    const card = s.deck[0]!;
    s.deck[0] = t.shield!;
    t.shield = card;
    expect(attackOdds(viewFor(s, me), t.id)).toEqual(before);
  });

  it('grows with the charge and matches the outcome of real attacks', () => {
    let gap = 0;
    let previous = 0;
    for (const charge of [0, 1, 2]) {
      let expected = 0;
      let hits = 0;
      let damage = 0;
      let expectedDamage = 0;
      const N = 4000;
      for (let seed = 1; seed <= N; seed++) {
        const s = createGame({ players: players(4), seed });
        const me = s.players[s.current]!;
        for (let i = 0; i < charge; i++) me.charge.push(s.deck.pop()!);
        const t = other(s);
        const o = attackOdds(viewFor(s, me.id), t.id)!;
        expected += o.pierce / N;
        expectedDamage += o.damage / N;
        const e = apply(s, me.id, { type: 'act', action: { type: 'attack', target: t.id } }).events.find((x) => x.type === 'attack');
        if (e?.type === 'attack' && e.damage > 0) {
          hits += 1 / N;
          damage += e.damage / N;
        }
      }
      gap = Math.max(gap, Math.abs(expected - hits));
      expect(Math.abs(expectedDamage - damage)).toBeLessThan(0.6);
      expect(expected).toBeGreaterThan(previous);
      previous = expected;
    }
    expect(gap).toBeLessThan(0.035);
  });
});

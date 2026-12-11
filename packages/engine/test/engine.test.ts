import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  actorOf,
  newRecord,
  replayRecord,
  apply,
  chooseBotCommand,
  createGame,
  eventsFor,
  fullDeck,
  legalCommands,
  viewFor,
  type Card,
  type Command,
  type GameState,
  type Suit,
} from '../src';

let uid = 0;
const C = (rank: number, suit: Suit = 'S'): Card => ({ id: `t${uid++}`, suit, rank });

interface PlayerSpec {
  hp?: number;
  life?: number[];
  shield?: number;
  shieldRevealed?: boolean;
  shieldSeenByOwner?: boolean;
  charge?: number[];
  lifeSwapUsed?: boolean;
}

/** Builds a state directly, so each rule can be tested in isolation. Deck is given top card first. */
function game(players: PlayerSpec[], deckTopFirst: number[] = [], current = 0): GameState {
  return {
    players: players.map((s, i) => {
      const life = (s.life ?? [10, 10]).map((r) => C(r, 'H'));
      return {
        id: `p${i}`,
        name: `P${i}`,
        life,
        hp: s.hp ?? life.reduce((t, c) => t + c.rank, 0),
        shield: C(s.shield ?? 5, 'C'),
        shieldRevealed: s.shieldRevealed ?? false,
        shieldSeenByOwner: s.shieldSeenByOwner ?? false,
        charge: (s.charge ?? []).map((r) => C(r, 'D')),
        lifeSwapUsed: s.lifeSwapUsed ?? false,
        eliminated: false,
      };
    }),
    deck: deckTopFirst.map((r) => C(r)).reverse(),
    discard: [],
    current,
    phase: 'action',
    turn: 1,
    lifeOffer: null,
    winner: null,
    rng: 42,
    seq: 0,
  };
}

const attack = (target: string): Command => ({ type: 'act', action: { type: 'attack', target } });
const charge: Command = { type: 'act', action: { type: 'charge' } };

describe('setup', () => {
  it('adds the two face-up life cards: Queen + 7 = 19 HP', () => {
    const deck = [C(12), C(7), C(3), C(1), C(1), C(1), ...fullDeck()];
    const s = createGame({ players: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], deckTopFirst: deck, first: 0 });
    expect(s.players[0]!.hp).toBe(19);
    expect(s.players[0]!.shield!.rank).toBe(3);
    expect(s.players[0]!.shieldRevealed).toBe(false);
  });

  it('supports 2 to 8 players: one deck up to 4, two decks from 5 (54 or 108 − 3n left)', () => {
    for (let n = 2; n <= 8; n++) {
      const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
      const s = createGame({ players, seed: n });
      expect(s.deck).toHaveLength((n <= 4 ? 54 : 108) - 3 * n);
      const ids = [...s.deck, ...s.players.flatMap((p) => [...p.life, p.shield!])].map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
    const players = Array.from({ length: 3 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    expect(createGame({ players, seed: 1, rules: { decks: 2 } }).deck).toHaveLength(108 - 9);
    expect(() => createGame({ players: [{ id: 'a', name: 'A' }], seed: 1 })).toThrow();
    const nine = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    expect(() => createGame({ players: nine, seed: 1 })).toThrow();
  });
});

describe('damage examples from SHIELD_REGLES.md §5.3', () => {
  const cases = [
    { name: 'simple attack with a 10', charge: [], card: 10, shield: 6, hp: 18, damage: 4, after: 14 },
    { name: 'tie', charge: [], card: 8, shield: 8, hp: 14, damage: 0, after: 14 },
    { name: 'stronger shield', charge: [], card: 3, shield: 9, hp: 14, damage: 0, after: 14 },
    { name: 'charge 7 then King', charge: [7], card: 13, shield: 12, hp: 16, damage: 8, after: 8 },
    { name: 'charge 4 then 8', charge: [4], card: 8, shield: 9, hp: 4, damage: 3, after: 1 },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const s = game([{ charge: c.charge }, { hp: c.hp, shield: c.shield }], [c.card]);
      const { state, events } = apply(s, 'p0', attack('p1'));
      const ev = events.find((e) => e.type === 'attack');
      expect(ev).toMatchObject({ attack: sum(c.charge) + c.card, damage: c.damage, hpAfter: c.after });
      expect(state.players[1]!.hp).toBe(c.after);
    });
  }

  it('attack exceeding remaining life (13 vs 5 at 6 HP) eliminates', () => {
    const s = game([{}, { hp: 6, shield: 5 }], [13]);
    const { state, events } = apply(s, 'p0', attack('p1'));
    expect(events.map((e) => e.type)).toEqual(['attack', 'eliminated', 'gameOver']);
    expect(state.players[1]!.eliminated).toBe(true);
    expect(state.phase).toBe('over');
    expect(state.winner).toBe('p0');
  });
});

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('shields', () => {
  it('is revealed by an attack, even a blocked one, and stays face up with the same value', () => {
    const s = game([{}, { shield: 12 }, {}], [3, 1, 1, 13]);
    let { state } = apply(s, 'p0', attack('p1'));
    expect(state.players[1]!.shieldRevealed).toBe(true);
    expect(state.players[1]!.hp).toBe(20);
    state = apply(state, 'p1', { type: 'act', action: { type: 'charge' } }).state;
    state = apply(state, 'p2', { type: 'act', action: { type: 'charge' } }).state;
    const r = apply(state, 'p0', attack('p1'));
    expect(r.events[0]).toMatchObject({ type: 'attack', shieldWasHidden: false, damage: 1 });
  });

  it('a new shield comes from the deck, face down; the old one goes to the discard', () => {
    const s = game([{}, { shield: 12, shieldRevealed: true }], [2]);
    const { state, events } = apply(s, 'p0', { type: 'act', action: { type: 'shieldOther', target: 'p1' } });
    expect(state.players[1]!.shield!.rank).toBe(2);
    expect(state.players[1]!.shieldRevealed).toBe(false);
    expect(state.discard.map((c) => c.rank)).toEqual([12]);
    expect(events[0]).toMatchObject({ type: 'shieldChange', target: 'p1', oldShield: { rank: 12 } });
  });

  it('the starting shield is secret to its owner too', () => {
    const s = game([{}, {}]);
    expect(viewFor(s, 'p0').players[0]!.shield).toEqual({ hidden: true });
  });

  it('a shield you give yourself is visible to you only, until it is attacked', () => {
    const s = game([{}, {}], [9, 4, 1]);
    let { state } = apply(s, 'p0', { type: 'act', action: { type: 'shieldSelf' } });
    expect(viewFor(state, 'p0').players[0]).toMatchObject({ shield: { rank: 9 }, shieldPrivate: true });
    expect(viewFor(state, 'p1').players[0]).toMatchObject({ shield: { hidden: true }, shieldPrivate: false });
    expect(viewFor(state, null).players[0]!.shield).toEqual({ hidden: true });
    state = apply(state, 'p1', attack('p0')).state;
    expect(viewFor(state, 'p1').players[0]).toMatchObject({ shield: { rank: 9 }, shieldPrivate: false });
    expect(viewFor(state, 'p0').players[0]!.shieldPrivate).toBe(false);
  });

  it('a shield someone else gives you is visible to you only, not to the giver', () => {
    const s = game([{}, {}, {}], [9]);
    const { state } = apply(s, 'p0', { type: 'act', action: { type: 'shieldOther', target: 'p1' } });
    expect(viewFor(state, 'p1').players[1]).toMatchObject({ shield: { rank: 9 }, shieldPrivate: true });
    expect(viewFor(state, 'p0').players[1]!.shield).toEqual({ hidden: true });
    expect(viewFor(state, 'p2').players[1]!.shield).toEqual({ hidden: true });
  });
});

describe('life replacement on any turn', () => {
  it.each([2, 3, 4, 5])('a player at %i HP may replace their life during someone else\'s turn', (hp) => {
    const s = game([{}, { hp }, {}], [8]);
    expect(legalCommands(s, 'p1')).toEqual([{ type: 'lifeSwap' }]);
    expect(legalCommands(s, 'p2')).toEqual([]);
    const { state, events } = apply(s, 'p1', { type: 'lifeSwap' });
    expect(state.players[1]!.hp).toBe(8);
    expect(state.current).toBe(0); // still p0's turn
    expect(events[0]).toMatchObject({ type: 'lifeSwap', player: 'p1' });
    expect(legalCommands(state, 'p1')).toEqual([]); // once per game
  });

  it('at 1 HP the offer pauses the table until that player decides', () => {
    const s = game([{}, { hp: 1, life: [1] }], [6]);
    const { state } = apply(s, 'p1', { type: 'lifeSwap' });
    expect(state.phase).toBe('lifeOffer');
    expect(actorOf(state)).toBe('p1');
    expect(legalCommands(state, 'p0')).toEqual([]);
    expect(viewFor(state, 'p1').lifeOffer).toMatchObject({ rank: 6 });
    expect(viewFor(state, 'p0')).toMatchObject({ lifeOffer: null, lifeOfferTo: 'p1' });
    const after = apply(state, 'p1', { type: 'acceptLife' }).state;
    expect(after.players[1]!.hp).toBe(6);
    expect(after.phase).toBe('action');
    expect(actorOf(after)).toBe('p0');
  });
});

describe('charge', () => {
  it('stacks without limit, survives other actions, and is fully used by the next attack', () => {
    let s = game([{}, { shield: 1 }], [5, 1, 6, 1, 4, 1, 2, 1, 3]);
    s = apply(s, 'p0', charge).state; // 5
    s = apply(s, 'p1', charge).state;
    s = apply(s, 'p0', charge).state; // 6
    s = apply(s, 'p1', charge).state;
    s = apply(s, 'p0', { type: 'act', action: { type: 'shieldSelf' } }).state; // charge kept
    s = apply(s, 'p1', charge).state;
    s = apply(s, 'p0', charge).state; // 2
    s = apply(s, 'p1', charge).state;
    expect(s.players[0]!.charge.map((c) => c.rank)).toEqual([5, 6, 2]);
    const { state, events } = apply(s, 'p0', attack('p1'));
    expect(events[0]).toMatchObject({ attack: 5 + 6 + 2 + 3, damage: 15 });
    expect(state.players[0]!.charge).toHaveLength(0);
  });

  it('is hidden from everyone, owner included', () => {
    let s = game([{}, {}], [9]);
    s = apply(s, 'p0', charge).state;
    for (const viewer of ['p0', 'p1', null]) {
      const v = viewFor(s, viewer);
      expect(v.players[0]!.chargeCount).toBe(1);
      expect(JSON.stringify(v)).not.toContain('"rank":9');
    }
  });
});

describe('charge under attack', () => {
  it('is lost on any hit that gets through the shield, whatever its value', () => {
    const s = game([{}, { shield: 2, charge: [10, 10] }], [5]);
    const { state, events } = apply(s, 'p0', attack('p1'));
    expect(events.map((e) => e.type)).toEqual(['attack', 'chargeLost', 'turnStart']);
    expect(state.players[1]!.charge).toHaveLength(0);
  });

  it("variant 'beats': lost when a damaging attack is greater than the charge", () => {
    const s = { ...game([{}, { shield: 2, charge: [3, 4] }], [9]), rules: { chargeLoss: 'beats' as const } };
    const { state, events } = apply(s, 'p0', attack('p1'));
    expect(events.map((e) => e.type)).toEqual(['attack', 'chargeLost', 'turnStart']);
    expect(state.players[1]!.charge).toHaveLength(0);
    expect(state.discard.map((c) => c.rank)).toEqual([9, 3, 4]);
  });

  it("variant 'beats': holds on a tie or a smaller attack, without revealing its value", () => {
    for (const card of [7, 5]) {
      const s = { ...game([{}, { shield: 2, charge: [3, 4] }], [card]), rules: { chargeLoss: 'beats' as const } };
      const { state, events } = apply(s, 'p0', attack('p1'));
      const held = events.find((e) => e.type === 'chargeHeld');
      expect(held).toEqual({ type: 'chargeHeld', player: 'p1', attack: card });
      expect(state.players[1]!.charge).toHaveLength(2);
      expect(JSON.stringify(viewFor(state, 'p1'))).not.toMatch(/"rank":[34],"id":"t|"suit":"D"/);
    }
  });

  it('is untouched when the shield blocks the attack', () => {
    const s = game([{}, { shield: 13, charge: [1] }], [12]);
    const { state, events } = apply(s, 'p0', attack('p1'));
    expect(events.some((e) => e.type === 'chargeLost' || e.type === 'chargeHeld')).toBe(false);
    expect(state.players[1]!.charge).toHaveLength(1);
  });
});

describe('rule variants (balance testing)', () => {
  it('maxCharge removes the charge action once the pile is full', () => {
    const s = { ...game([{ charge: [3, 4] }, {}], [5]), rules: { maxCharge: 2 } };
    expect(legalCommands(s, 'p0')).not.toContainEqual(charge);
  });

  it("chargeLoss 'never' keeps the charge whatever happens", () => {
    const s = { ...game([{}, { shield: 2, charge: [1] }], [13]), rules: { chargeLoss: 'never' as const } };
    expect(apply(s, 'p0', attack('p1')).state.players[1]!.charge).toHaveLength(1);
  });

  it('in a 2-player game the second player starts with +3 HP', () => {
    const deck = [C(12), C(7), C(3), C(5), C(5), C(1), ...fullDeck()];
    const s = createGame({ players: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], deckTopFirst: deck, first: 0 });
    expect(s.players.map((p) => p.hp)).toEqual([19, 13]);
    const three = createGame({ players: ['a', 'b', 'c'].map((id) => ({ id, name: id })), deckTopFirst: [...deck, C(2), C(2), C(2)], first: 0 });
    expect(three.players[1]!.hp).toBe(10);
  });

  it('noAttackFirstTurn forbids attacking on turn 1 only', () => {
    const s = { ...game([{}, {}], [5, 5, 5]), rules: { noAttackFirstTurn: true } };
    expect(legalCommands(s, 'p0').some((c) => c.type === 'act' && c.action.type === 'attack')).toBe(false);
    const next = apply(s, 'p0', charge).state;
    expect(legalCommands(next, 'p1').some((c) => c.type === 'act' && c.action.type === 'attack')).toBe(true);
  });
});

describe('life replacement', () => {
  it.each([2, 3, 4, 5])('at %i HP replacement is blind and binding, even if worse', (hp) => {
    const s = game([{ hp }, {}], [2]);
    expect(legalCommands(s, 'p0')).toContainEqual({ type: 'lifeSwap' });
    const { state, events } = apply(s, 'p0', { type: 'lifeSwap' });
    expect(state.players[0]!.hp).toBe(2);
    expect(state.players[0]!.lifeSwapUsed).toBe(true);
    expect(state.current).toBe(0); // the normal action still follows
    expect(events[0]).toMatchObject({ type: 'lifeSwap', hpBefore: hp, hpAfter: 2 });
    expect(legalCommands(state, 'p0')).not.toContainEqual({ type: 'lifeSwap' });
  });

  it('is not available above 5 HP', () => {
    expect(legalCommands(game([{ hp: 6 }, {}], [2]), 'p0')).not.toContainEqual({ type: 'lifeSwap' });
  });

  it('at exactly 1 HP shows the card first; accepting sets HP to it', () => {
    const s = game([{ hp: 1 }, {}], [12]);
    const offered = apply(s, 'p0', { type: 'lifeSwap' });
    expect(offered.state.phase).toBe('lifeOffer');
    expect(viewFor(offered.state, 'p0').lifeOffer?.rank).toBe(12);
    expect(viewFor(offered.state, 'p1').lifeOffer).toBeNull();
    expect(eventsFor(offered.events, 'p1')[0]).toMatchObject({ type: 'lifeOffer', card: null });
    const { state } = apply(offered.state, 'p0', { type: 'acceptLife' });
    expect(state.players[0]!.hp).toBe(12);
    expect(state.phase).toBe('action');
  });

  it('declining at 1 HP keeps 1 HP and still uses the only replacement', () => {
    const s = game([{ hp: 1 }, {}], [1]);
    const offered = apply(s, 'p0', { type: 'lifeSwap' }).state;
    const { state } = apply(offered, 'p0', { type: 'declineLife' });
    expect(state.players[0]!.hp).toBe(1);
    expect(state.players[0]!.lifeSwapUsed).toBe(true);
    expect(state.discard.map((c) => c.rank)).toEqual([1]);
  });

  it('not above 5 HP, and never for the actions of another player\'s turn', () => {
    const s = game([{}, { hp: 6 }], [2]);
    expect(() => apply(s, 'p1', { type: 'lifeSwap' })).toThrow();
    expect(() => apply(s, 'p1', charge)).toThrow();
  });
});

describe('turns, discard and deck', () => {
  it('skips eliminated players clockwise', () => {
    const s = game([{}, { hp: 1, shield: 1 }, {}], [13, 1]);
    const { state } = apply(s, 'p0', attack('p1'));
    expect(state.current).toBe(2);
  });

  it('reshuffles the discard pile into a new deck when empty', () => {
    const s = game([{}, { shield: 13 }], [4]);
    s.discard = [C(7), C(8)];
    const r1 = apply(s, 'p0', attack('p1'));
    const r2 = apply(r1.state, 'p1', charge);
    expect(r2.events[0]).toMatchObject({ type: 'reshuffle', count: 3 });
  });

  it('with no card anywhere, a player attacks with charge only or passes', () => {
    const s = game([{ charge: [6] }, {}], []);
    expect(legalCommands(s, 'p0').every((c) => c.type === 'act' && c.action.type === 'attack')).toBe(true);
    const s2 = game([{}, {}], []);
    expect(legalCommands(s2, 'p0')).toEqual([{ type: 'act', action: { type: 'pass' } }]);
  });

  it('rejects out-of-turn and invalid targets', () => {
    const s = game([{}, {}], [5]);
    expect(() => apply(s, 'p1', charge)).toThrow();
    expect(() => apply(s, 'p0', attack('p0'))).toThrow();
    expect(() => apply(s, 'p0', attack('nobody'))).toThrow();
  });
});

describe('invariants over random bot games (2–8 players)', () => {
  it('conserves every card, never leaks hidden cards, and keeps state consistent', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 8 }), fc.integer({ min: 0, max: 2 ** 31 }), (n, seed) => {
        const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
        let s = createGame({ players, seed });
        let r = seed;
        const rand = () => ((r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
        for (let step = 0; step < 3000 && s.phase !== 'over'; step++) {
          const me = s.players[s.current]!.id;
          const view = viewFor(s, me);
          const cmd = chooseBotCommand(view, legalCommands(s, me), rand);
          s = apply(s, me, cmd).state;

          const all = [
            ...s.deck,
            ...s.discard,
            ...(s.lifeOffer ? [s.lifeOffer] : []),
            ...s.players.flatMap((p) => [...p.life, ...(p.shield ? [p.shield] : []), ...p.charge]),
          ];
          const total = n <= 4 ? 54 : 108;
          expect(all).toHaveLength(total);
          expect(new Set(all.map((c) => c.id)).size).toBe(total);

          for (const p of s.players) {
            if (p.eliminated) expect(p.hp).toBeLessThanOrEqual(0);
            else expect(p.hp).toBeGreaterThan(0);
          }
          const leak = JSON.stringify(viewFor(s, null));
          for (const p of s.players) {
            for (const c of p.charge) expect(leak).not.toContain(`"id":"${c.id}"`);
            if (p.shield && !p.shieldRevealed) expect(leak).not.toContain(`"id":"${p.shield.id}"`);
          }
          for (const viewer of s.players) {
            const seen = JSON.stringify(viewFor(s, viewer.id));
            for (const p of s.players) {
              const secret = p.shield && !p.shieldRevealed && !(p.shieldSeenByOwner && p.id === viewer.id);
              if (secret) expect(seen).not.toContain(`"id":"${p.shield!.id}"`);
            }
          }
        }
      }),
      { numRuns: 60 },
    );
  });
});

describe('game records (dataset)', () => {
  it.each([true, false])('a recorded game replays exactly (jokers: %s); tampering is rejected', (jokers) => {
    const players = [
      { id: 'you', name: 'Me', kind: 'human' as const },
      { id: 'b1', name: 'Bot', kind: 'bot' as const },
      { id: 'b2', name: 'Bot 2', kind: 'bot' as const },
    ];
    let state = createGame({ players, seed: 1234, rules: { jokers } });
    const rec = newRecord('local', state, 1234, players);
    let rnd = 7;
    const random = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
    while (state.phase !== 'over') {
      const who = actorOf(state);
      const cmd = chooseBotCommand(viewFor(state, who), legalCommands(state, who), random);
      rec.moves.push({ player: who, cmd, by: who === 'you' ? 'human' : 'bot', ms: 0 });
      state = apply(state, who, cmd).state;
    }
    rec.finished = true;
    rec.winner = state.winner;
    const serialized = JSON.parse(JSON.stringify(rec));
    if (!jokers) delete serialized.rules.jokers; // old records have no joker option
    const ok = replayRecord(serialized);
    expect(ok.ok).toBe(true);
    expect(replayRecord({ ...rec, winner: rec.winner === 'you' ? 'b1' : 'you' }).ok).toBe(false);
    expect(replayRecord({ ...rec, seed: 99 }).ok).toBe(false);
  });
});


describe('alternating jokers', () => {
  const J = (): Card => ({ ...C(-1), joker: true });
  it('adds two unique jokers per deck', () => {
    expect(fullDeck().filter(c => c.joker)).toHaveLength(2);
    expect(fullDeck(2).filter(c => c.joker)).toHaveLength(4);
    expect(fullDeck(1, false)).toHaveLength(52);
  });
  it('counts dealt life in seat order but leaves starting shields unresolved', () => {
    const s = createGame({ players: [{ id: 'p0', name: 'A' }, { id: 'p1', name: 'B' }], first: 0,
      deckTopFirst: [J(), C(3), J(), J(), C(4), J(), C(2)], rules: { secondPlayerHp: 0 } });
    expect(s.players.map(p => p.hp)).toEqual([23, 4]);
    expect(s.jokersRevealed).toBe(2);
    expect(s.players.map(p => p.shield!.rank)).toEqual([-1, -1]);
    expect(viewFor(s, 'p0').players[0]!.shield).toEqual({ hidden: true });
    const after = apply(s, 'p0', attack('p1')).state;
    expect(after.players[1]!.shield!.rank).toBe(20);
    expect(after.players[0]!.shield!.rank).toBe(-1);
  });
  it('reveals attack then charges then shield; resolved shields keep their value', () => {
    const s = game([{}, { hp: 100 }]);
    s.deck = [C(1), J()]; s.players[0]!.charge = [J()]; s.players[1]!.shield = J();
    const first = apply(s, 'p0', attack('p1'));
    expect(first.events.find(e => e.type === 'attack')).toMatchObject({ card: { rank: 20 }, charge: [{ rank: 0 }], shield: { rank: 20 }, damage: 0 });
    expect(first.state.jokersRevealed).toBe(3);
    first.state.current = 0;
    const next = apply(first.state, 'p0', attack('p1')).state;
    expect(next.jokersRevealed).toBe(3);
    expect(next.players[1]!.shield!.rank).toBe(20);
    expect(s.deck[1]!.rank).toBe(-1); // input state is immutable
  });
  it('does not count charging or looking privately at a replacement shield', () => {
    let s = game([{}, {}]); s.deck = [J(), J()];
    s = apply(s, 'p0', charge).state;
    expect(s.jokersRevealed ?? 0).toBe(0);
    s = apply(s, 'p1', { type: 'act', action: { type: 'shieldSelf' } }).state;
    expect(s.jokersRevealed ?? 0).toBe(0);
    expect(viewFor(s, 'p1').players[1]!.shield).toMatchObject({ joker: true, rank: -1 });
    expect(viewFor(s, 'p0').players[1]!.shield).toEqual({ hidden: true });
  });
  it('counts a hidden joker discarded face up and reassigns it after recycling', () => {
    const s = game([{}, {}], [3]); s.players[0]!.shield = J();
    const replaced = apply(s, 'p0', { type: 'act', action: { type: 'shieldSelf' } }).state;
    expect(replaced.discard[0]).toMatchObject({ joker: true, rank: 20 });
    const hit = apply(replaced, 'p1', attack('p0'));
    expect(hit.events.find(e => e.type === 'attack')).toMatchObject({ card: { joker: true, rank: 0 }, attack: 0 });
    expect(hit.state.jokersRevealed).toBe(2);
    expect(replaced.discard[0]!.rank).toBe(20);
  });
  it.each([0, 1])('eliminates a life-swap recipient at zero (seat %i) and ends a duel', (seat) => {
    const s = game([{ hp: 5 }, { hp: 5 }]); s.deck = [J()]; s.jokersRevealed = 1;
    const result = apply(s, `p${seat}`, { type: 'lifeSwap' });
    expect(result.state.players[seat]).toMatchObject({ hp: 0, eliminated: true });
    expect(result.state.phase).toBe('over');
    expect(result.state.winner).toBe(`p${1-seat}`);
    expect(result.events.map(e => e.type)).toEqual(['lifeSwap', 'eliminated', 'gameOver']);
  });
  it('keeps the active player after an off-turn elimination with survivors', () => {
    const s = game([{}, { hp: 5 }, {}]); s.deck = [J()]; s.jokersRevealed = 1;
    const next = apply(s, 'p1', { type: 'lifeSwap' }).state;
    expect(next.current).toBe(0); expect(next.phase).toBe('action');
  });
  it('advances past the active player if their replacement kills them', () => {
    const s = game([{ hp: 5 }, {}, {}]); s.deck = [J()]; s.jokersRevealed = 1;
    const next = apply(s, 'p0', { type: 'lifeSwap' }).state;
    expect(next.current).toBe(1); expect(next.phase).toBe('action');
  });
  it('allows refusing a zero joker at 1 HP, while consuming its place in the sequence', () => {
    const s = game([{ hp: 1 }, {}]); s.deck = [J()]; s.jokersRevealed = 1;
    const offer = apply(s, 'p0', { type: 'lifeSwap' }).state;
    expect(offer.lifeOffer!.rank).toBe(0);
    const next = apply(offer, 'p0', { type: 'declineLife' }).state;
    expect(next.players[0]).toMatchObject({ hp: 1, eliminated: false, lifeSwapUsed: true });
    expect(next.jokersRevealed).toBe(2);
    expect(apply(offer, 'p0', { type: 'acceptLife' }).state.players[0]!.eliminated).toBe(true);
  });
});

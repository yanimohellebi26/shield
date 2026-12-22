import { it } from 'vitest';
import { GAMES, pct, play, print, ratio, SEED } from './measure';

/** Why two decks from 5 players: how many attack and life cards had already been seen face up in the game. */
it('card repeats', () => {
  const lines = [1, 2].map((decks) => {
    const drawn: number[] = [];
    const again: number[] = [];
    for (let g = 0; g < GAMES; g++) {
      const seen = new Set<string>();
      let d = 0;
      let a = 0;
      play(Array(8).fill('smart'), SEED + g, { decks }, {
        start: (s) => s.players.forEach((p) => p.life.forEach((c) => seen.add(c.id))),
        event: (e) => {
          const c = e.type === 'attack' || e.type === 'lifeSwap' ? e.card : null;
          if (!c) return;
          d++;
          if (seen.has(c.id)) a++;
          seen.add(c.id);
        },
      });
      drawn.push(d);
      again.push(a);
    }
    return `${decks} deck(s): ${pct(ratio(again, drawn))}`;
  });
  print('8 players, attack and life cards already seen in the game', lines);
});

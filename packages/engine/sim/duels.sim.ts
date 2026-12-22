import { it } from 'vitest';
import type { RuleOptions } from '../src/types';
import { games, pct, play, print, ratio } from './measure';

/** Two players: each strategy against the shipped bot, changing seats every game. */
function duel(name: string, rules: Partial<RuleOptions> = {}) {
  const rs = games((g, seed) => play(g % 2 ? ['smart', name] : [name, 'smart'], seed, rules));
  return pct(ratio(rs.map((x, g) => (x.winnerSeat === g % 2 ? 1 : 0))));
}

it('duels', () => {
  const lines = ['legacy', 'random', 'aggressive', 'charge1', 'charge2', 'charge3', 'charge4', 'defender'].map((name) => `${name}: ${duel(name)}`);
  // The legacy bot predates the jokers, so it is also measured without them.
  lines.push(`legacy, no jokers: ${duel('legacy', { jokers: false })}`);
  print('2 players, wins against the shipped bot (fair 50 %)', lines);
});

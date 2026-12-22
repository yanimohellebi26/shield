import { it } from 'vitest';
import type { RuleOptions } from '../src/types';
import { firstPlayer, games, pct, play, print } from './measure';

/** Two players: how often the first player wins, and what the HP bonus and the jokers change. */
const CASES: [string, Partial<RuleOptions>][] = [
  ['rules in force (+3 HP, jokers)', {}],
  ['no HP bonus', { secondPlayerHp: 0 }],
  ['+4 HP', { secondPlayerHp: 4 }],
  ['+5 HP', { secondPlayerHp: 5 }],
  ['+3 HP, no jokers', { jokers: false }],
  ['no HP bonus, no jokers', { secondPlayerHp: 0, jokers: false }],
];

it('first player', () => {
  const lines = CASES.map(([label, rules]) => `${label}: ${pct(firstPlayer(games((_, seed) => play(['smart', 'smart'], seed, rules))))}`);
  print('2 players, first player wins', lines);
});

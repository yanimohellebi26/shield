import { describe, expect, it } from 'vitest';
import { actorOf, apply, chooseBotCommand, createGame, legalCommands, viewFor, type BotLevel } from '../src/index';
import { nextRandom } from './random';

/** Share of games won by one `level` seat against `others`, seats and seeds rotating. */
function share(level: BotLevel, others: BotLevel, players: number, games: number): number {
  const random = nextRandom(20261224);
  let wins = 0;
  for (let g = 0; g < games; g++) {
    const seat = `p${g % players}`;
    let s = createGame({ players: Array.from({ length: players }, (_, i) => ({ id: `p${i}`, name: '' })), seed: 700_000_000 + g * 7919 });
    for (let k = 0; s.phase !== 'over' && k < 2000; k++) {
      const id = actorOf(s);
      s = apply(s, id, chooseBotCommand(viewFor(s, id), legalCommands(s, id), random, id === seat ? level : others)).state;
    }
    if (s.winner === seat) wins++;
  }
  return wins / games;
}

describe('computer levels', () => {
  // Pure chance: 25 % at four, 50 % at two.
  it('hard beats normal, and normal beats easy', () => {
    const r = { hard4: share('hard', 'normal', 4, 4000), hard2: share('hard', 'normal', 2, 4000), easy4: share('easy', 'normal', 4, 4000), easy2: share('easy', 'normal', 2, 4000) };
    expect(r.hard4).toBeGreaterThan(0.31);
    expect(r.hard2).toBeGreaterThan(0.51);
    expect(r.easy4).toBeLessThan(0.23);
    expect(r.easy2).toBeLessThan(0.45);
  }, 60_000);
});

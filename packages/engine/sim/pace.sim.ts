import { expect, it } from 'vitest';
import { firstPlayer, games, pct, play, print, quantile, ratio } from './measure';

/** Pace, fairness and action mix under the rules in force, with the shipped bot in every seat. */
it('pace', () => {
  const lines: string[] = [];
  for (const n of [2, 4, 8]) {
    const rs = games((_, seed) => play(Array(n).fill('smart'), seed));
    expect(rs.filter((x) => x.stalled)).toEqual([]);
    const turns = rs.map((x) => x.turns);
    const total = rs.map((x) => Object.values(x.actions).reduce((a, b) => a + b, 0));
    const share = (...types: string[]) => pct(ratio(rs.map((x) => types.reduce((a, t) => a + (x.actions[t] ?? 0), 0)), total));
    const attacks = rs.map((x) => x.attacks);
    const damage = ratio(rs.map((x) => x.damage), attacks);
    lines.push(
      `${n}p: median ${quantile(turns, 0.5)} turns = ${(quantile(turns, 0.5) / n).toFixed(1)} rounds (p90 ${(quantile(turns, 0.9) / n).toFixed(1)}); ` +
        `first player ${pct(firstPlayer(rs))} (fair ${100 / n} %); ` +
        `charge ${share('charge')}, attack ${share('attack')}, shields ${share('shieldSelf', 'shieldOther')}; ` +
        `blocked ${pct(ratio(rs.map((x) => x.blocked), attacks))}; damage per attack ${damage.r.toFixed(2)} ± ${damage.ci.toFixed(2)}; ` +
        `games with a reshuffle ${pct(ratio(rs.map((x) => (x.reshuffles > 0 ? 1 : 0))))}`,
    );
  }
  print('Rules in force, bot in every seat', lines);
});

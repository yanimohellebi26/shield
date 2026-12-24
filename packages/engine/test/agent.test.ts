/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { actionIndex, actorOf, apply, createGame, encode, legalCommands, loadAgent, viewFor } from '../src/index';
import checks from './agent.json';

/** The agent in the game must see and decide exactly what it saw and decided in training (ml/shield_rl/export.py). */
describe('trained agent', () => {
  const file = readFileSync(new URL('../../../apps/web/public/ai/agent.bin', import.meta.url));
  const agent = loadAgent(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);

  it('sees the same numbers and gives the same probabilities as in training', () => {
    expect(checks.length).toBeGreaterThan(30);
    for (const c of checks) {
      let s = createGame({ players: Array.from({ length: c.n }, (_, i) => ({ id: `p${i}`, name: '' })), seed: c.seed });
      const position = () => {
        const id = actorOf(s);
        return { id, view: viewFor(s, id), legal: legalCommands(s, id) };
      };
      for (const m of c.moves) {
        const { id, view, legal } = position();
        s = apply(s, id, legal.find((l) => actionIndex(view, l) === m)!).state;
      }
      const { view, legal } = position();
      const o = encode(view);
      c.obs.forEach((x, i) => expect(Math.abs(o[i]! - x), `game ${c.seed}, number ${i}`).toBeLessThan(2e-4));
      const ranked = agent.rank(view, legal);
      expect(ranked.reduce((n, r) => n + r.p, 0)).toBeCloseTo(1, 5);
      for (const r of ranked) expect(Math.abs(r.p - c.p[actionIndex(view, r.command)]!)).toBeLessThan(0.01);
    }
  });

  it('refuses a file that is not an agent', () => {
    expect(() => loadAgent(new ArrayBuffer(4))).toThrow();
    expect(() => loadAgent(file.buffer.slice(file.byteOffset, file.byteOffset + 100) as ArrayBuffer)).toThrow();
  });
});

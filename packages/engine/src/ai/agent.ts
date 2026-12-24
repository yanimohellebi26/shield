import type { Command } from '../types';
import type { GameView } from '../view';
import { actionIndex, ACTIONS, encode, GLOBAL, OPPONENTS, PER_OPPONENT } from './encode';

/**
 * Runs the trained network (ml/shield_rl/model.py) without any library: it is a few small matrix products.
 * File written by ml/shield_rl/export.py: "SHLD", version, width, then the layers as 16-bit floats.
 */
export interface Agent {
  /** Probability of each legal command, best first. */
  rank(view: GameView, legal: Command[]): { command: Command; p: number }[];
}

interface Layer {
  inputs: number;
  outputs: number;
  /** Row by row, then the biases. */
  w: Float32Array;
}

function half(h: number): number {
  const e = (h >> 10) & 31;
  const m = h & 1023;
  const v = e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15);
  return h & 0x8000 ? -v : v;
}

function run(l: Layer, x: Float32Array, relu: boolean): Float32Array {
  const y = new Float32Array(l.outputs);
  const bias = l.inputs * l.outputs;
  for (let i = 0; i < l.outputs; i++) {
    let s = l.w[bias + i]!;
    const row = i * l.inputs;
    for (let j = 0; j < l.inputs; j++) s += l.w[row + j]! * x[j]!;
    y[i] = relu && s < 0 ? 0 : s;
  }
  return y;
}

const join = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export function loadAgent(data: ArrayBuffer): Agent {
  const head = new DataView(data);
  if (head.byteLength < 8 || head.getUint32(0) !== 0x53484c44 || head.getUint16(4, true) !== 1) throw new Error('Not a SHIELD agent (version 1)');
  const width = head.getUint16(6, true);
  let at = 8;
  const layer = (inputs: number, outputs: number): Layer => {
    const w = new Float32Array((inputs + 1) * outputs);
    for (let i = 0; i < w.length; i++, at += 2) w[i] = half(head.getUint16(at, true));
    return { inputs, outputs, w };
  };
  const each = [layer(GLOBAL + PER_OPPONENT, width), layer(width, width)];
  const all = [layer(GLOBAL + 2 * width, 2 * width), layer(2 * width, 2 * width)];
  const foe = [layer(3 * width, width), layer(width, 2)];
  const own = layer(2 * width, 6);
  if (at !== data.byteLength) throw new Error('Unexpected size for a SHIELD agent');

  function scores(o: Float32Array): Float32Array {
    const me = o.subarray(0, GLOBAL);
    const mean = new Float32Array(width);
    const max = new Float32Array(width);
    const foes: (Float32Array | null)[] = [];
    let here = 0;
    for (let k = 0; k < OPPONENTS; k++) {
      const f = o.subarray(GLOBAL + k * PER_OPPONENT, GLOBAL + (k + 1) * PER_OPPONENT);
      if (!f[0]) {
        foes.push(null);
        continue;
      }
      here++;
      const e = run(each[1]!, run(each[0]!, join(me, f), true), true);
      for (let i = 0; i < width; i++) {
        mean[i]! += e[i]!;
        max[i] = Math.max(max[i]!, e[i]!);
      }
      foes.push(e);
    }
    for (let i = 0; i < width; i++) mean[i]! /= Math.max(1, here);
    const whole = run(all[1]!, run(all[0]!, join(me, mean, max), true), true);
    const out = new Float32Array(ACTIONS).fill(-Infinity);
    foes.forEach((e, k) => {
      if (!e) return;
      const s = run(foe[1]!, run(foe[0]!, join(e, whole), true), false);
      out[k] = s[0]!;
      out[7 + k] = s[1]!;
    });
    out.set(run(own, whole, false), 14);
    return out;
  }

  return {
    rank(view, legal) {
      const s = scores(encode(view));
      const list = legal.map((command) => ({ command, p: s[actionIndex(view, command)]! }));
      const top = Math.max(...list.map((x) => x.p));
      for (const x of list) x.p = Math.exp(x.p - top);
      const total = list.reduce((n, x) => n + x.p, 0);
      for (const x of list) x.p /= total;
      return list.sort((a, b) => b.p - a.p);
    },
  };
}

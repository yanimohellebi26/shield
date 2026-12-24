// Bakes the molten-gold noise used under the active seat, with FastNoise Lite (MIT, Jordan Peck).
//   node tools/noise/bake.mjs <path to fastnoise-lite/JavaScript/FastNoiseLite.js> <out.pgm>
// The picture tiles: opposite edges are cross-faded.
import { readFileSync, writeFileSync } from 'node:fs';
const [, , lib, out] = process.argv;
const source = readFileSync(lib, 'utf8');
const { default: FastNoiseLite } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const N = 256;
const vein = new FastNoiseLite(7);
vein.SetNoiseType(FastNoiseLite.NoiseType.OpenSimplex2);
vein.SetFractalType(FastNoiseLite.FractalType.Ridged);
vein.SetFractalOctaves(4);
vein.SetFrequency(0.016);
const warp = new FastNoiseLite(21);
warp.SetNoiseType(FastNoiseLite.NoiseType.OpenSimplex2);
warp.SetFrequency(0.012);
const at = (x, y) => vein.GetNoise(x + warp.GetNoise(x, y) * 26, y + warp.GetNoise(x + 90, y - 40) * 26) * 0.5 + 0.5;
const raw = new Float32Array(N * N);
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const u = x / N;
    const v = y / N;
    raw[y * N + x] = (at(x, y) * (1 - u) + at(x - N, y) * u) * (1 - v) + (at(x, y - N) * (1 - u) + at(x - N, y - N) * u) * v;
  }
const lo = Math.min(...raw);
const hi = Math.max(...raw);
writeFileSync(out, Buffer.concat([Buffer.from(`P5 ${N} ${N} 255\n`), Buffer.from(raw.map((n) => ((n - lo) / (hi - lo)) * 255))]));

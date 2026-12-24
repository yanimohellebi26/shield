import { useSyncExternalStore } from 'react';

/**
 * Sound effects with the Web Audio API. Cards and small knocks: Kenney CC0 packs; weapons and shields:
 * generated for the game (see CREDITS.md). Files in public/sfx.
 * Every sound goes through one mix: placed left or right like its player, a touch of room, a limiter.
 * Each bank holds variants; a random one plays with a slight pitch change so repeats don't sound mechanical.
 * Browsers only allow audio after a user gesture: call unlockAudio() from a click handler.
 */
const BANKS = {
  shuffle: ['shuffle'],
  slide: ['slide-1', 'slide-2', 'slide-3', 'slide-4', 'slide-5', 'slide-6', 'slide-7', 'slide-8'],
  place: ['place-1', 'place-2', 'place-3', 'place-4'],
  shove: ['shove-1', 'shove-2', 'shove-3', 'shove-4'],
  fan: ['fan-1', 'fan-2'],
  break: ['break-0', 'break-1', 'break-2'],
  tap: ['tap-0', 'tap-1', 'tap-2'],
  chime: ['chime'],
  sword: ['sword-0'],
  axe: ['axe-0', 'axe-1'],
  hammer: ['hammer-0', 'hammer-1'],
  guard: ['guard-0', 'guard-1'],
  shatter: ['shatter-0', 'shatter-1'],
  forge: ['forge-0'],
  swing: ['swing-0'],
  fall: ['fall-0'],
  turn: ['turn-0'],
  win: ['win-0'],
  knock: ['knock'],
} as const;

export type Sound = keyof typeof BANKS;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
/** Entry of the mix (dry and room), before the volume. */
let bus: GainNode | null = null;
const buffers = new Map<string, AudioBuffer>();
const lastPlayed = new Map<Sound, number>();

// ---------------------------------------------------------------- preferences

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

let enabled = load('shield.sound', true);
let volume = load('shield.volume', 0.7);
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

export function setSoundEnabled(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem('shield.sound', JSON.stringify(on));
  } catch {
    // Not persisted; applies to this session.
  }
  if (master) master.gain.value = on ? volume : 0;
  notify();
}

export function setVolume(v: number) {
  volume = Math.max(0, Math.min(1, v));
  try {
    localStorage.setItem('shield.volume', JSON.stringify(volume));
  } catch {
    // Not persisted; applies to this session.
  }
  if (master && enabled) master.gain.value = volume;
  notify();
}

const snapshot = () => `${enabled}|${volume}`;
export function useSoundPrefs(): { enabled: boolean; volume: number } {
  useSyncExternalStore((f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  }, snapshot);
  return { enabled, volume };
}

// ---------------------------------------------------------------- playback

/** Echo of a small stone room: noise that dies in half a second, darker as it fades. */
function roomImpulse(c: AudioContext): AudioBuffer {
  const n = Math.floor(c.sampleRate * 0.55);
  const buf = c.createBuffer(2, n, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let low = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      low += (Math.random() * 2 - 1 - low) * (0.55 - t * 0.42);
      d[i] = low * Math.exp(-t * 6.5);
    }
  }
  return buf;
}

/** Creates the audio context on the first user gesture and loads every sound. Safe to call often. */
export function unlockAudio() {
  if (typeof window === 'undefined') return;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = enabled ? volume : 0;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 8;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    bus = ctx.createGain();
    const room = ctx.createConvolver();
    room.buffer = roomImpulse(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.16;
    bus.connect(limiter);
    bus.connect(room).connect(wet).connect(limiter);
    limiter.connect(master).connect(ctx.destination);
    const names = Object.values(BANKS).flat();
    for (const name of names) {
      fetch(`${import.meta.env.BASE_URL}sfx/${name}.ogg`)
        .then((r) => r.arrayBuffer())
        .then((data) => ctx!.decodeAudioData(data))
        .then((buf) => buffers.set(name, buf))
        .catch(() => undefined);
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

/** Air cut by a weapon: filtered noise sweeping down, longer and deeper for a heavy one (weight 0..1). */
export function whoosh(weight: number) {
  if (!ctx || !master || !enabled) return;
  const dur = 0.2 + weight * 0.16;
  const n = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.sin((i / n) * Math.PI) ** 1.5;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 1.4;
  f.frequency.setValueAtTime(700 - weight * 300, ctx.currentTime);
  f.frequency.exponentialRampToValueAtTime(2300 - weight * 1200, ctx.currentTime + dur * 0.8);
  const g = ctx.createGain();
  g.gain.value = 0.35 + weight * 0.25;
  src.connect(f).connect(g).connect(bus!);
  src.start();
}

/** Low body of a blow under the recorded impacts, so heavy weapons are felt (weight 0..1). */
export function thud(weight: number) {
  if (!ctx || !master || !enabled) return;
  const t0 = ctx.currentTime;
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(130 - weight * 40, t0);
  o.frequency.exponentialRampToValueAtTime(38, t0 + 0.22);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.25 + weight * 0.5, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2 + weight * 0.2);
  o.connect(g).connect(bus!);
  o.start(t0);
  o.stop(t0 + 0.45);
}

/** Plays a random variant of `sound`; `x` is where it happens on the table (world units), `rate` its pitch. Silently does nothing before unlock or when muted. */
export function play(sound: Sound, opts: { volume?: number; delay?: number; x?: number; rate?: number } = {}) {
  if (!ctx || !master || !enabled) return;
  // Bursts of the same sound (e.g. eight cards dealt at once) would just add up into noise.
  const now = performance.now();
  if (now - (lastPlayed.get(sound) ?? 0) < 35) return;
  lastPlayed.set(sound, now);
  const bank = BANKS[sound];
  const buf = buffers.get(bank[Math.floor(Math.random() * bank.length)]!);
  if (!buf) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = (0.95 + Math.random() * 0.1) * (opts.rate ?? 1);
  const gain = ctx.createGain();
  gain.gain.value = opts.volume ?? 1;
  const pan = ctx.createStereoPanner();
  pan.pan.value = Math.max(-0.65, Math.min(0.65, (opts.x ?? 0) / 11));
  src.connect(gain).connect(pan).connect(bus!);
  src.start(ctx.currentTime + (opts.delay ?? 0));
}

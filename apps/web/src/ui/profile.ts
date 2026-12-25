import { useSyncExternalStore } from 'react';
import { PLAYABLE_LEVELS, type PlayableLevel } from '@shield/engine';

/** What this browser remembers about its player: results, chosen level, whether the game was taught. */
export interface Results {
  games: number;
  wins: number;
  /** Victories in a row, up to the last game. */
  streak: number;
}

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not remembered; still applies now.
  }
}

const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
const notify = () => listeners.forEach((f) => f());

let results: Results = { games: 0, wins: 0, streak: 0, ...read<Partial<Results>>('shield.results', {}) };
export function addResult(won: boolean) {
  results = { games: results.games + 1, wins: results.wins + (won ? 1 : 0), streak: won ? results.streak + 1 : 0 };
  write('shield.results', results);
  notify();
}
export const useResults = () => useSyncExternalStore(subscribe, () => results);

const savedLevel = read<PlayableLevel | 'hard'>('shield.level', 'normal');
// 'hard' was a level of its own until the trained agent took its place.
let level: PlayableLevel = savedLevel === 'hard' ? 'trained' : PLAYABLE_LEVELS.includes(savedLevel) ? savedLevel : 'normal';
export const botLevel = () => level;
export function setBotLevel(l: PlayableLevel) {
  level = l;
  write('shield.level', l);
  notify();
}
export const useBotLevel = () => useSyncExternalStore(subscribe, botLevel);

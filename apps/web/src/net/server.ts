import type { GameRecord } from '@shield/engine';
import { useGame } from '../game/store';

/** WebSocket URL of the game server (VITE_SERVER_URL in production, port 2567 on this host in dev). */
export function serverUrl(): string {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env;
  const secure = location.protocol === 'https:';
  return `${secure ? 'wss' : 'ws'}://${location.hostname}:2567`;
}

const httpUrl = (path: string) => `${serverUrl().replace(/^ws/, 'http')}${path}`;

/** The free server sleeps after 15 min without traffic; a recent answer means it is still up. */
const AWAKE_FOR_MS = 10 * 60_000;
const GIVE_UP_MS = 120_000;
const RETRY_MS = 4000;
let answeredAt = -Infinity;
let probe: Promise<boolean> | null = null;
let insist = false;

/**
 * Wakes the game server if it sleeps (about a minute) and resolves to true once it answers.
 * Called without waiting when the lobby opens; with `retry` when someone wants an online table,
 * so that a failed request is tried again. `serverWaking` in the store drives the lobby note.
 */
export function wakeServer(retry = false): Promise<boolean> {
  insist ||= retry;
  if (performance.now() - answeredAt < AWAKE_FOR_MS) return Promise.resolve(true);
  probe ??= ask().finally(() => {
    probe = null;
    insist = false;
  });
  return probe;
}

async function ask(): Promise<boolean> {
  // An awake server answers at once: no note then.
  const note = setTimeout(() => useGame.setState({ serverWaking: true }), 1200);
  const start = performance.now();
  try {
    for (;;) {
      try {
        const res = await fetch(httpUrl('/api/health'), { cache: 'no-store' });
        if (res.status < 500) {
          answeredAt = performance.now();
          return true;
        }
      } catch {
        // Not reachable yet.
      }
      if (!insist || performance.now() - start > GIVE_UP_MS) return false;
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  } finally {
    clearTimeout(note);
    useGame.setState({ serverWaking: false });
  }
}

/** Sends a finished local game to the server, which checks it by replay and adds it to the dataset. */
export function uploadRecord(rec: GameRecord) {
  void fetch(httpUrl('/api/games'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rec), keepalive: true }).catch(() => {
    // Offline or server asleep: this game is simply not recorded.
  });
}

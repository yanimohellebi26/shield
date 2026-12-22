import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { put } from '@vercel/blob';
import { withoutNames, type GameRecord } from '@shield/engine';
import { isId, isIsoDate } from './parseRecord';

/**
 * Where finished games go (the dataset, see docs/DATASET.md):
 * - Vercel Blob when BLOB_READ_WRITE_TOKEN is set (production): games/YYYY-MM-DD/<id>.json, private.
 * - a local folder when GAME_LOG_DIR is set (development).
 * - nowhere otherwise (tests).
 *
 * Never rejects: callers do not wait for it, and a lost record must not stop the tables being played.
 */
export async function saveRecord(rec: GameRecord): Promise<void> {
  try {
    // Both become part of the file path.
    if (!isIsoDate(rec.startedAt) || !isId(rec.id)) throw new Error('bad id or startedAt');
    const day = rec.startedAt.slice(0, 10);
    const name = `games/${day}/${rec.id}.json`;
    const body = JSON.stringify({ ...rec, players: withoutNames(rec.players) });
    if (process.env.BLOB_READ_WRITE_TOKEN) {
      await put(name, body, { access: 'private', contentType: 'application/json', addRandomSuffix: false });
    } else if (process.env.GAME_LOG_DIR) {
      const dir = join(process.env.GAME_LOG_DIR, 'games', day);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, `${rec.id}.json`), body);
    } else {
      return;
    }
    console.log(`saved ${name} (${rec.source}, ${rec.moves.length} moves)`);
  } catch (err) {
    console.error('could not save a game record:', err instanceof Error ? err.message : err);
  }
}

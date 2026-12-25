#!/usr/bin/env node
/**
 * Removes the typed names from the recorded games written before 22 December 2026, when names were still stored.
 *
 *   BLOB_READ_WRITE_TOKEN=... node tools/strip-names.mjs           lists what would change, writes nothing
 *   BLOB_READ_WRITE_TOKEN=... node tools/strip-names.mjs --write   rewrites those files in place
 *
 * Only `players[].name` changes (p0, p1...): moves and results stay, and the engine does not use names to replay.
 * Names are never printed. Running it again changes nothing more.
 */
import { get, list, put } from '@vercel/blob';

const write = process.argv.includes('--write');
if (!process.env.BLOB_READ_WRITE_TOKEN) {
  console.error('Set BLOB_READ_WRITE_TOKEN (Vercel dashboard, Storage, shield-games, .env.local).');
  process.exit(1);
}

let cursor;
let seen = 0;
let named = 0;
do {
  const page = await list({ prefix: 'games/', cursor, limit: 1000 });
  for (const { pathname } of page.blobs) {
    seen++;
    const file = await get(pathname, { access: 'private', useCache: false });
    const rec = JSON.parse(await new Response(file.stream).text());
    if (rec.players.every((p, i) => p.name === `p${i}`)) continue;
    named++;
    console.log(`${write ? 'rewritten' : 'has names'}: ${pathname}`);
    if (!write) continue;
    rec.players = rec.players.map((p, i) => ({ ...p, name: `p${i}` }));
    await put(pathname, JSON.stringify(rec), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
  }
  cursor = page.hasMore ? page.cursor : undefined;
} while (cursor);
console.log(`${seen} game(s) read, ${named} with names${write ? ', all rewritten' : '; nothing written, add --write to rewrite them'}.`);

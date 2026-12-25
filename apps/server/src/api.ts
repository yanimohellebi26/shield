import express, { type Application } from 'express';
import { replayRecord } from '@shield/engine';
import { parseLocalRecord } from './parseRecord';
import { saveRecord } from './records';

/** POST /api/games: local games (played in the browser against bots) are sent here to join the dataset. */
export function mountApi(app: Application) {
  const recent = new Map<string, number[]>();
  function tooMany(ip: string) {
    const now = Date.now();
    for (const [key, times] of recent) if (now - times.at(-1)! >= 60_000) recent.delete(key);
    const hits = (recent.get(ip) ?? []).filter((t) => now - t < 60_000);
    hits.push(now);
    recent.set(ip, hits);
    return hits.length > 10;
  }

  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
    next();
  });
  /** Pinged when the lobby opens: wakes the free server and tells the browser when it is ready. */
  app.get('/api/health', (_req, res) => void res.sendStatus(204));
  app.post('/api/games', express.json({ limit: '512kb' }), (req, res) => {
    // Render sits behind Cloudflare, which writes the visitor's address here; req.ip is the proxy's.
    if (tooMany(req.get('cf-connecting-ip') ?? req.ip ?? '?')) return void res.status(429).json({ error: 'slow down' });
    // Trust nothing: the shape is checked field by field, then the game must replay exactly.
    const parsed = parseLocalRecord(req.body);
    if (!parsed.ok) return void res.status(400).json({ error: parsed.error });
    const check = replayRecord(parsed.rec);
    if (!check.ok) return void res.status(400).json({ error: check.error });
    void saveRecord(parsed.rec);
    res.status(201).json({ ok: true });
  });
}

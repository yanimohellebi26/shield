import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client, type Room } from '@colyseus/sdk';
import { defineRoom, defineServer } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { apply, chooseBotCommand, createGame, legalCommands, newRecord, replayRecord, viewFor, type Command, type GameRecord, type GameView } from '@shield/engine';
import { ShieldRoom, type LobbyMessage } from '../src/ShieldRoom';
import { mountApi } from '../src/api';
import { MAX_MOVES } from '../src/parseRecord';
import { saveRecord } from '../src/records';

/** The dataset: what may enter it, under which names, and that nothing sent to it stops the server. */
const PORT = 2900 + Math.floor(Math.random() * 90);
const NAME = 'Zebulon';
let server: ReturnType<typeof defineServer>;
let dir: string;

beforeAll(async () => {
  process.env.SHIELD_TIME_SCALE = '0.005';
  server = defineServer({ transport: new WebSocketTransport(), rooms: { shield: defineRoom(ShieldRoom) }, express: mountApi });
  await server.listen(PORT);
});
afterAll(async () => {
  await server.gracefullyShutdown(false);
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'shield-records-'));
  process.env.GAME_LOG_DIR = dir;
  return async () => {
    delete process.env.GAME_LOG_DIR;
    await rm(dir, { recursive: true, force: true });
  };
});

async function files(): Promise<string[]> {
  const names = await readdir(dir, { recursive: true });
  return Promise.all(names.filter((n) => n.endsWith('.json')).map((n) => readFile(join(dir, n), 'utf8')));
}

/** A finished game against one bot, as the browser sends it. */
function localGame(seed: number): GameRecord {
  const players = [
    { id: 'you', name: NAME, kind: 'human' as const },
    { id: 'bot0', name: 'Aria', kind: 'bot' as const },
  ];
  let state = createGame({ players, seed });
  const rec = newRecord('local', state, seed, players);
  while (state.phase !== 'over') {
    const id = state.players[state.current]!.id;
    const cmd = chooseBotCommand(viewFor(state, id), legalCommands(state, id), () => 0.5);
    state = apply(state, id, cmd).state;
    rec.moves.push({ player: id, cmd, by: id === 'you' ? 'human' : 'bot', ms: rec.moves.length * 1000 });
  }
  return JSON.parse(JSON.stringify({ ...rec, finished: true, winner: state.winner, endedAt: new Date().toISOString() })) as GameRecord;
}

async function post(body: unknown, headers = {}) {
  const res = await fetch(`http://localhost:${PORT}/api/games`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return res.status;
}

// The server accepts 10 posts a minute from one address: this file must stay below that.
describe('POST /api/games', () => {
  it('refuses malformed records with a 400, keeps running, and an open table goes on', async () => {
    const host = await new Client(`ws://localhost:${PORT}`).create('shield', { name: 'Ana', seats: 2 });
    const lobbies: LobbyMessage[] = [];
    host.onMessage('lobby', (m: LobbyMessage) => lobbies.push(m));
    const good = localGame(7);
    const byHuman = { ...good, moves: good.moves.map((m) => ({ ...m, by: 'human' as const })) };
    expect(replayRecord(byHuman).ok).toBe(true); // it replays, so only the shape check stops it

    expect(await post({ ...good, startedAt: undefined })).toBe(400);
    expect(await post({ ...good, startedAt: 1766437200000 })).toBe(400);
    expect(await post({ ...good, startedAt: '../../etc/' })).toBe(400);
    expect(await post(byHuman)).toBe(400);
    expect(await post({ ...good, rules: { decks: 1e9 } })).toBe(400);
    const tooLong = Array.from({ length: MAX_MOVES + 1 }, () => good.moves[0]);
    expect(await post({ ...good, moves: tooLong })).toBe(400);
    expect(await files()).toEqual([]);

    const before = lobbies.length;
    host.send('seats', 4);
    await waitFor(() => lobbies.length > before);
    expect(lobbies.at(-1)!.seats).toBe(4);
    await host.leave();

    expect(await post(good)).toBe(201);
    await waitFor(async () => (await files()).length === 1);
  });

  it('keeps only known fields, without the names', async () => {
    const good = localGame(8);
    const players = good.players.map((p) => ({ ...p, name: NAME, note: NAME }));
    const moves = good.moves.map((m) => ({ ...m, note: NAME, cmd: { ...m.cmd, note: NAME } }));
    expect(await post({ ...good, email: NAME, players, moves })).toBe(201);
    await waitFor(async () => (await files()).length === 1);
    const saved = (await files())[0]!;
    expect(saved).not.toContain(NAME);
    const rec = JSON.parse(saved) as GameRecord;
    expect(rec.players.map((p) => p.name)).toEqual(['p0', 'p1']);
    expect(replayRecord(rec).ok).toBe(true);
  });

  it('limits each visitor separately behind the proxy', async () => {
    const from = (ip: string) => post({}, { 'cf-connecting-ip': ip });
    for (let i = 0; i < 10; i++) expect(await from('192.0.2.1')).toBe(400);
    expect(await from('192.0.2.1')).toBe(429);
    expect(await from('192.0.2.2')).toBe(400);
  });
});

it('saveRecord never rejects', async () => {
  await expect(saveRecord({ ...localGame(10), startedAt: undefined as unknown as string })).resolves.toBeUndefined();
  await expect(saveRecord(null as unknown as GameRecord)).resolves.toBeUndefined();
  expect(await files()).toEqual([]);
});

/** Two people play a whole online game; `answers` = what each said about recording (undefined: not asked). */
async function onlineGame(answers: (boolean | undefined)[]): Promise<boolean> {
  let over = 0;
  const rooms: Room[] = [];
  const lobbies: LobbyMessage[] = [];
  for (const [i, record] of answers.entries()) {
    const client = new Client(`ws://localhost:${PORT}`);
    const options = { name: `${NAME}${i}`, seats: 2, record };
    const room: Room = i === 0 ? await client.create('shield', options) : await client.joinById(rooms[0]!.roomId, options);
    rooms.push(room);
    room.onMessage('lobby', (m: LobbyMessage) => {
      if (i === 0) lobbies.push(m);
    });
    const act = (p: { events: { type: string }[]; view: GameView; legal: Command[] }) => {
      if (p.events.some((e) => e.type === 'gameOver')) over++;
      const pick = p.legal.find((c) => c.type === 'act' && c.action.type === 'attack') ?? p.legal[0];
      if (pick && p.view.current === 'you') setTimeout(() => room.send('cmd', pick), 5);
    };
    room.onMessage('start', act);
    room.onMessage('update', act);
    room.onMessage('error', () => undefined);
  }
  await waitFor(() => lobbies.at(-1)?.players.length === answers.length);
  const { recorded } = lobbies.at(-1)!;
  rooms[0]!.send('start');
  await waitFor(() => over === answers.length, 60_000);
  for (const r of rooms) await r.leave();
  await sleep(200);
  return recorded;
}

describe('online tables', () => {
  it('records a game without the names when everyone accepts', async () => {
    expect(await onlineGame([true, true])).toBe(true);
    const saved = await files();
    expect(saved).toHaveLength(1);
    expect(saved[0]).not.toContain(NAME);
    expect(replayRecord(JSON.parse(saved[0]!) as GameRecord).ok).toBe(true);
  }, 90_000);

  it('records nothing when one person refuses', async () => {
    expect(await onlineGame([true, false])).toBe(false);
    expect(await files()).toEqual([]);
  }, 90_000);

  it('records nothing when one person was not told (old page still open)', async () => {
    expect(await onlineGame([true, undefined])).toBe(false);
    expect(await files()).toEqual([]);
  }, 90_000);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean | Promise<boolean>, ms = 10_000) {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(20);
  }
}

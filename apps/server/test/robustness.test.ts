import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Client, type Room } from '@colyseus/sdk';
import type { Command, GameView } from '@shield/engine';
import type { LobbyMessage } from '../src/ShieldRoom';

/** The real server process (src/index.ts), fed with anything but valid messages while a table is being played. */
const PORT = 3000 + Math.floor(Math.random() * 90);
let server: ChildProcess;
let output = '';

beforeAll(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url))], {
    env: { ...process.env, PORT: String(PORT), SHIELD_TIME_SCALE: '0.005', GAME_LOG_DIR: '', BLOB_READ_WRITE_TOKEN: '' },
  });
  for (const stream of [server.stdout!, server.stderr!]) stream.on('data', (d) => (output += String(d)));
  await waitFor(healthy, 30_000);
}, 40_000);
afterAll(async () => {
  if (server.exitCode !== null) return;
  const closed = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await closed;
});

const healthy = () => fetch(`http://localhost:${PORT}/api/health`).then((r) => r.status === 204, () => false);
const create = (options: unknown) => new Client(`ws://localhost:${PORT}`).create('shield', options as object);

function listen(room: Room) {
  const seen = { lobbies: [] as LobbyMessage[], starts: 0, updates: 0, over: 0 };
  const act = (p: { events: { type: string }[]; view: GameView; legal: Command[] }) => {
    if (p.view.phase === 'over') seen.over++;
    else if (p.legal.length) setTimeout(() => room.send('cmd', p.legal[0]), 5);
  };
  room.onMessage('lobby', (m: LobbyMessage) => seen.lobbies.push(m));
  room.onMessage('start', (p) => (seen.starts++, act(p)));
  room.onMessage('update', (p) => (seen.updates++, act(p)));
  for (const type of ['clock', 'chat', 'error', 'resume']) room.onMessage(type, () => undefined);
  return seen;
}

it('a table opened with an impossible number of seats gets a valid one, and its game starts', async () => {
  for (const [seats, expected] of [['abc', 4], [{}, 4], [null, 4], [-3, 2], [1e9, 8], [2.4, 2]] as const) {
    const room = await create({ name: 'Ana', seats });
    const seen = listen(room);
    await waitFor(() => seen.lobbies.length > 0);
    expect(seen.lobbies[0]!.seats).toBe(expected);
    room.send('start');
    await waitFor(() => seen.starts === 1);
    await room.leave();
  }
  expect(await healthy()).toBe(true);
}, 30_000);

it('malformed messages change nothing at their table and never reach the others', async () => {
  const other = await create({ name: 'Ben', seats: 3 });
  const witness = listen(other);
  other.send('start');
  await waitFor(() => witness.starts === 1);

  const room = await create({ name: { toString: 1 }, key: 12, record: 'yes', seats: 3 });
  const seen = listen(room);
  const values = [undefined, null, NaN, Infinity, -1, 'abc', '', true, [], {}, 10n, new Date(NaN), new Uint8Array(8), { type: 'act' }, { type: 'act', action: null }, { type: 'act', action: { type: 'attack', target: 'p0', extra: 10n } }, { type: 'act', action: { type: 'attack', target: { id: 1 } } }, { type: 'lifeSwap', extra: 10n }, { text: 12, reaction: {} }];
  const flood = () => {
    for (const type of ['seats', 'cmd', 'chat', 'record']) for (const v of values) room.send(type, v);
  };
  flood();
  room.send('seats', 8);
  await waitFor(() => seen.lobbies.at(-1)?.seats === 8);
  room.send('start');
  await waitFor(() => seen.starts === 1);
  flood();

  // Unknown types, and frames that are not even messages. Their sender may be disconnected.
  const frames = [[], [0], [13], [13, 255], [13, 163, 99], [14, 1], [255, 255, 255], [17, 200]];
  const oddities = [...['nobody-listens', '__proto__', 'constructor'].map((type) => (r: Room) => values.forEach((v) => r.send(type, v))), ...frames.map((f) => (r: Room) => r.connection.send(new Uint8Array(f)))];
  for (const send of oddities) {
    const stranger = await create({ name: ['x'] });
    listen(stranger);
    send(stranger);
    await sleep(30);
    void stranger.leave(); // never answers when the server has already closed the connection
  }

  expect(await healthy()).toBe(true);
  expect(server.exitCode).toBeNull();
  expect(output).not.toContain('uncaught');
  await waitFor(() => witness.over > 0, 30_000);
  other.send('rematch');
  await waitFor(() => witness.starts === 2);
  await other.leave();
  await room.leave();
}, 90_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean | Promise<boolean>, ms = 10_000) {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error(`timed out; server output:\n${output.slice(-3000)}`);
    await sleep(20);
  }
}

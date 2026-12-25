import { defineRoom, defineServer } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ShieldRoom } from './ShieldRoom';
import { mountApi } from './api';

/** SHIELD game server, one room per table: "shield" tables are joined with their code, "open" ones by quick play. */
const port = Number(process.env.PORT ?? 2567);

const server = defineServer({
  // A client that misses 3 pings in a row (30-40 s of silence) is dropped; shorter network
  // hiccups (Wi-Fi, mobile) are tolerated.
  transport: new WebSocketTransport({ pingInterval: 10_000, pingMaxRetries: 3 }),
  rooms: { shield: defineRoom(ShieldRoom), open: defineRoom(ShieldRoom, { open: true }) },
  express: mountApi,
  // By default Colyseus closes every table on the first error nobody caught: handled below instead.
  gracefullyShutdown: false,
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void server.gracefullyShutdown());

await server.listen(port);
console.log(`SHIELD server listening on :${port}`);

// Last resort, once the server is up. Rooms already isolate their own errors; one that slips
// through is logged, and the tables being played go on.
process.on('uncaughtException', (err) => console.error('uncaught exception:', err));
process.on('unhandledRejection', (err) => console.error('unhandled rejection:', err));

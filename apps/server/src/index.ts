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
});

server.listen(port).then(() => console.log(`SHIELD server listening on :${port}`));

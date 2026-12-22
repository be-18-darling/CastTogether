import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createServer } from './server.js';

async function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const queue = [], waiting = [];
  ws.on('message', (d) => { const m = JSON.parse(d); const w = waiting.shift(); w ? w(m) : queue.push(m); });
  await once(ws, 'open');
  const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => waiting.push(r));
  return {
    ws, send: (m) => ws.send(JSON.stringify(m)),
    until: async (type) => { for (;;) { const m = await next(); if (m.type === type) return m; } },
  };
}

test('rooms, permissions, signalling, host migration, limit', { timeout: 5000 }, async (t) => {
  const server = createServer({ maxPeers: 2 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const [a, b, c] = [await client(port), await client(port), await client(port)];
  t.after(() => { [a, b, c].forEach((x) => x.ws.terminate()); server.close(); });

  a.send({ type: 'create', name: 'A' });
  const room = await a.until('joined');
  b.send({ type: 'join', name: 'B', code: room.code, token: 'x'.repeat(32) });
  assert.equal((await b.until('error')).error, 'bad_invite');
  b.send({ type: 'join', name: 'B', code: room.code, token: room.token });
  const guest = await b.until('joined');
  c.send({ type: 'join', name: 'C', code: room.code, token: room.token });
  assert.equal((await c.until('error')).error, 'room_full');

  const state = { type: 'sync', url: 'https://example.com/v.mp4', playing: false, time: 12, rate: 1 };
  b.send(state);
  assert.equal((await b.until('error')).error, 'host_only');
  a.send(state);
  assert.equal((await b.until('sync')).time, 12);
  a.send({ type: 'signal', to: guest.id, data: { stop: true } });
  assert.equal((await b.until('signal')).from, room.id);
  b.send({ type: 'sync', url: 'javascript:alert(1)' });
  assert.equal((await b.until('error')).error, 'bad_message');

  a.ws.close();
  let roster;
  do roster = await b.until('roster'); while (roster.peers.length !== 1);
  assert.equal(roster.host, guest.id);
});

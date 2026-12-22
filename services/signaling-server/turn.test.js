import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHmac } from 'node:crypto';
import WebSocket from 'ws';
import { createServer, turnCredentials } from './server.js';

test('TURN-ключі короткострокові й перевіряються HMAC', () => {
  const c = turnCredentials('secret', 'u1', 3600, 1000000);
  assert.equal(c.username, '4600:u1');
  assert.equal(c.credential, createHmac('sha1', 'secret').update('4600:u1').digest('base64'));
});
test('сервер видає STUN і TURN лише за налаштування', async (t) => {
  for (const [opts, n] of [[{}, 1], [{ turnUrl: 'turn:t.example:3478', turnSecret: 's' }, 2]]) {
    const server = createServer(opts); server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/ws`); await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'create', name: 'A' }));
    const [raw] = await once(ws, 'message'); const m = JSON.parse(raw);
    assert.equal(m.ice.length, n);
    if (n === 2) assert.ok(m.ice[1].username && m.ice[1].credential);
    ws.terminate(); server.close();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createServer } from './server.js';
test('ping без кімнати повертає pong', async () => {
  const s = createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening');
  const ws = new WebSocket(`ws://127.0.0.1:${s.address().port}/ws`); await once(ws, 'open');
  ws.send('{"type":"ping"}');
  assert.equal(JSON.parse((await once(ws, 'message'))[0]).type, 'pong');
  ws.terminate(); s.close();
});

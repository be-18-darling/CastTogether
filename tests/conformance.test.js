import test from 'node:test';
import { once } from 'node:events';
import { createServer } from '../services/signaling-server/server.js';
import { run } from './conformance.mjs';
test('Node-сервер проходить перевірку протоколу', async () => {
  const s = createServer({ accountSecret: 'conformance-secret-123' }); s.listen(0, '127.0.0.1'); await once(s, 'listening');
  try { await run(`ws://127.0.0.1:${s.address().port}/ws`, 'conformance-secret-123'); } finally { s.close(); }
});

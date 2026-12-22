// Перевірка протоколу кімнат. Працює проти будь-якого сервера: node tests/conformance.mjs ws://127.0.0.1:8799/ws
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

async function client(url) {
  const ws = new WebSocket(url), queue = [], waiting = [];
  ws.on('message', (d) => { const m = JSON.parse(d); const w = waiting.shift(); w ? w(m) : queue.push(m); });
  await once(ws, 'open');
  const next = () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => waiting.push(r)));
  return { ws, send: (m) => ws.send(JSON.stringify(m)), until: async (type) => { for (;;) { const m = await next(); if (m.type === type) return m; } } };
}

export async function run(url, secret) {
  const all = [];
  const mk = async () => { const c = await client(url); all.push(c); return c; };
  try {
    const a = await mk();
    a.send({ type: 'ping' }); await a.until('pong');
    a.send({ type: 'create', name: 'A' });
    const room = await a.until('joined');
    assert.ok(room.ice.length >= 1 && Array.isArray(room.lan) && room.state === null);
    const x = await mk();
    x.send({ type: 'join', name: 'X', code: room.code, token: 'x'.repeat(32) });
    assert.equal((await x.until('error')).error, 'bad_invite');
    const peers = [];
    for (const name of 'BCDE') {
      const c = await mk(); c.send({ type: 'join', name, code: room.code, token: room.token });
      peers.push({ c, ...(await c.until('joined')) });
    }
    const f = await mk();
    f.send({ type: 'join', name: 'F', code: room.code, token: room.token });
    assert.equal((await f.until('error')).error, 'room_full');
    const [b, c] = peers;
    const state = { type: 'sync', url: 'https://example.com/v.mp4', playing: false, time: 12, rate: 1 };
    b.c.send(state); assert.equal((await b.c.until('error')).error, 'host_only');
    a.send({ ...state, url: 'javascript:alert(1)' }); assert.equal((await a.until('error')).error, 'bad_message');
    a.send(state); assert.equal((await b.c.until('sync')).time, 12);
    a.send({ type: 'signal', to: b.id, data: { stop: true } }); assert.equal((await b.c.until('signal')).from, room.id);
    b.c.send({ type: 'signal', to: c.id, data: {} }); assert.equal((await b.c.until('error')).error, 'bad_target');
    b.c.send({ type: 'signal', to: c.id, data: { voice: true, join: true } }); assert.equal((await b.c.until('error')).error, 'voice_not_allowed'); // Free без голосу
    c.c.send({ type: 'signal', to: room.id, data: { x: 1 } }); assert.equal((await a.until('signal')).from, c.id);
    b.c.send({ type: 'chat', text: 'hi' }); assert.equal((await c.c.until('chat')).from, 'B');
    // Watch Party: передача керування, черга, вилучення
    b.c.send({ type: 'grant', to: c.id, allow: true }); assert.equal((await b.c.until('error')).error, 'host_only');
    a.send({ type: 'grant', to: c.id, allow: true });
    let ro; do ro = await c.c.until('roster'); while (!ro.controllers.includes(c.id));
    c.c.send({ ...state, time: 20 }); assert.equal((await a.until('sync')).time, 20);
    b.c.send({ type: 'queue_add', url: 'https://example.com/2.mp4' });
    let q; do q = await a.until('queue'); while (q.items.length !== 1);
    assert.equal(q.items[0].by, 'B');
    b.c.send({ type: 'queue_next' }); assert.equal((await b.c.until('error')).error, 'not_allowed');
    c.c.send({ type: 'queue_next' }); assert.equal((await a.until('sync')).url, 'https://example.com/2.mp4');
    do q = await a.until('queue'); while (q.items.length !== 0);
    a.send({ type: 'kick', to: c.id }); await once(c.c.ws, 'close', { signal: AbortSignal.timeout(3000) });
    a.ws.close();
    let r; do r = await b.c.until('roster'); while (r.peers.length !== 3);
    assert.equal(r.host, b.id);
    { // безпека каналу: Origin і ліміт повідомлень
      const u = new URL(url), raw = (origin) => new WebSocket(url, origin ? { headers: { Origin: origin } } : {});
      const evil = raw('https://evil.example');
      const [, res] = await once(evil, 'unexpected-response'); res.destroy();
      assert.equal(res.statusCode, 403);
      for (const origin of [`http://${u.host}`, 'chrome-extension://abcdefghijklmnop', null]) {
        const ok = raw(origin); await once(ok, 'open'); ok.send('{"type":"ping"}');
        assert.equal(JSON.parse((await once(ok, 'message'))[0]).type, 'pong'); ok.terminate();
      }
      const flood = raw(null); await once(flood, 'open');
      for (let i = 0; i < 1000; i++) flood.send('{"type":"ping"}');
      await once(flood, 'close', { signal: AbortSignal.timeout(3000) }); // сервер має розірвати з’єднання
    }
    if (secret) { // перевірка тарифів: потрібен той самий ACCOUNT_SECRET, що й на сервері
      const { signToken } = await import('../packages/authentication/index.js');
      const open = async (auth) => { const c = await mk(); c.send({ type: 'create', name: 'T', auth }); return c; };
      const soon = Math.floor(Date.now() / 1000) + 3600;
      const pro = await (await open(signToken({ sub: 'u', tier: 'pro', until: soon }, secret))).until('joined');
      const joinPro = async (n) => { const c = await mk(); c.send({ type: 'join', name: n, code: pro.code, token: pro.token }); return { c, ...(await c.until('joined')) }; };
      assert.deepEqual([pro.tier, pro.limits.maxPeers, pro.limits.maxHeight, pro.limits.maxFps], ['pro', 30, 2160, 60]);
      assert.equal((await (await open('підроблений')).until('error')).error, 'bad_auth');
      assert.equal((await (await open(signToken({ sub: 'u', tier: 'pro', until: 1 }, secret))).until('joined')).tier, 'free');
      const [v1, v2] = [await joinPro('V1'), await joinPro('V2')]; // Pro: голосові сигнали між учасниками дозволені
      v1.c.send({ type: 'signal', to: v2.id, data: { voice: true, join: true } });
      assert.equal((await v2.c.until('signal')).from, v1.id);
      v1.c.send({ type: 'signal', to: v1.id, data: { voice: true } }); assert.equal((await v1.c.until('error')).error, 'bad_target');
    }
  } finally { all.forEach((x) => x.ws.terminate()); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) run(process.argv[2], process.env.ACCOUNT_SECRET).then(() => console.log('conformance ok'), (e) => { console.error(e); process.exit(1); });

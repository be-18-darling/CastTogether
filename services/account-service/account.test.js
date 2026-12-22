import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createAccountServer, entitlement } from './index.js';
import { createServer } from '../signaling-server/server.js';
import { signToken, verifyToken } from '../../packages/authentication/index.js';

const secret = 'test-secret-1234567890', admin = 'admin-token-123456';
const clock = { t: Date.now() };
const listen = async (s) => { s.listen(0, '127.0.0.1'); await once(s, 'listening'); return `http://127.0.0.1:${s.address().port}`; };
const call = (base, path, body, token, method = 'POST') => fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: method === 'GET' ? undefined : JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
const create = async (port, auth) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'create', name: 'A', ...(auth && { auth }) }));
  const m = JSON.parse((await once(ws, 'message'))[0]); ws.terminate(); return m;
};

test('акаунти, тарифи та їх застосування сигнальним сервером', async (t) => {
  const acc = createAccountServer({ secret, adminToken: admin, now: () => clock.t });
  const sig = createServer({ accountSecret: secret });
  const base = await listen(acc), sigBase = await listen(sig), port = sig.address().port;
  t.after(() => { acc.close(); sig.close(); });

  assert.equal((await call(base, '/register', { email: 'a@x.com', password: 'short', name: 'A' })).status, 400);
  const reg = await call(base, '/register', { email: 'A@x.com', password: 'password123', name: 'Анна' });
  assert.equal(reg.status, 201); assert.equal(reg.body.user.tier, 'free');
  assert.equal((await call(base, '/register', { email: 'a@x.com', password: 'password123', name: 'B' })).status, 409);
  const me = await call(base, '/me', null, reg.body.token, 'GET'); assert.equal(me.body.user.name, 'Анна');
  assert.equal((await call(base, '/me', null, reg.body.token.slice(0, -2) + 'xx', 'GET')).status, 401);

  assert.equal((await call(base, '/billing/grant', { email: 'a@x.com', tier: 'pro', days: 30 }, 'wrong')).status, 401);
  assert.equal((await call(base, '/billing/grant', { email: 'a@x.com', tier: 'pro', days: 30 }, admin)).body.user.tier, 'pro');
  const login = await call(base, '/login', { email: 'a@x.com', password: 'password123' });
  assert.equal(verifyToken(login.body.token, secret, clock.t).tier, 'pro');

  const pro = await create(port, login.body.token);
  assert.deepEqual([pro.tier, pro.limits.maxPeers, pro.limits.maxHeight], ['pro', 30, 2160]);
  assert.deepEqual([(await create(port)).tier, (await create(port)).limits.maxPeers], ['free', 5]);
  assert.equal((await create(port, 'підроблений')).error, 'bad_auth');
  const stale = signToken({ sub: 'x', tier: 'pro', until: 1 }, secret);
  assert.equal((await create(port, stale)).tier, 'free');

  clock.t += 31 * 86400 * 1000;
  assert.equal(entitlement({ tier: 'pro', until: Math.floor((clock.t - 86400000) / 1000) }, clock.t), 'free');
  assert.equal((await call(base, '/login', { email: 'a@x.com', password: 'password123' })).body.user.tier, 'free');

  for (let i = 0; i < 5; i++) assert.equal((await call(base, '/login', { email: 'a@x.com', password: 'wrong-pass' })).status, 401);
  assert.equal((await call(base, '/login', { email: 'a@x.com', password: 'password123' })).status, 429);
});

test('зміна пароля та видалення акаунта', async (t) => {
  const acc = createAccountServer({ secret, adminToken: admin });
  const base = await listen(acc); t.after(() => acc.close());
  const reg = await call(base, '/register', { email: 'd@x.com', password: 'password123', name: 'D' });
  const tok = reg.body.token;
  assert.equal((await call(base, '/me/password', { password: 'wrong-pass', newPassword: 'newpassword1' }, tok)).status, 401);
  assert.equal((await call(base, '/me/password', { password: 'password123', newPassword: 'newpassword1' }, tok)).status, 200);
  assert.equal((await call(base, '/login', { email: 'd@x.com', password: 'password123' })).status, 401);
  assert.equal((await call(base, '/login', { email: 'd@x.com', password: 'newpassword1' })).status, 200);
  assert.equal((await call(base, '/me/delete', { password: 'newpassword1' }, tok)).status, 200);
  assert.equal((await call(base, '/login', { email: 'd@x.com', password: 'newpassword1' })).status, 401);
  assert.equal((await call(base, '/me', null, tok, 'GET')).status, 401);
});

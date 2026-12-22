import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hashPassword, checkPassword, signToken, verifyToken } from '../../packages/authentication/index.js';
import { PLANS, tierOf } from '../../packages/shared-types/plans.js';

export const entitlement = (u, now = Date.now()) => (u.until * 1000 > now ? tierOf(u.tier) : 'free');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createAccountServer({ secret, adminToken, file, now = () => Date.now() }) {
  if (!secret || secret.length < 16) throw new Error('ACCOUNT_SECRET має містити щонайменше 16 символів');
  const users = new Map(file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).map((u) => [u.email, u]) : []);
  const fails = new Map();
  let dummy;
  const save = () => { if (!file) return; writeFileSync(file + '.tmp', JSON.stringify([...users.values()])); renameSync(file + '.tmp', file); };
  const view = (u) => ({ id: u.id, name: u.name, tier: entitlement(u, now()), until: u.until });
  const issue = (u) => signToken({ sub: u.id, name: u.name, tier: entitlement(u, now()), until: u.until }, secret, 3600, now());
  const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer /, '');

  return http.createServer(async (req, res) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
    const send = (code, body) => res.writeHead(code, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 10240) return send(413, { error: 'too_large' }); }
    let b = {};
    try { b = raw ? JSON.parse(raw) : {}; } catch { return send(400, { error: 'bad_json' }); }
    if (b === null || typeof b !== 'object') return send(400, { error: 'bad_json' });
    const email = String(b.email ?? '').trim().toLowerCase();
    const route = `${req.method} ${req.url.split('?')[0]}`;

    if (route === 'POST /register') {
      const name = String(b.name ?? '').trim();
      if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email) || typeof b.password !== 'string' || b.password.length < 8 || b.password.length > 128 || !name || name.length > 32) return send(400, { error: 'bad_input' });
      if (users.has(email)) return send(409, { error: 'email_taken' });
      const hash = await hashPassword(b.password);
      if (users.has(email)) return send(409, { error: 'email_taken' });
      const u = { id: randomBytes(8).toString('hex'), email, name, hash, tier: 'free', until: 0 };
      users.set(email, u); save();
      return send(201, { token: issue(u), user: view(u) });
    }
    if (route === 'POST /login') {
      const key = `${req.socket.remoteAddress}|${email}`, t = now();
      if (fails.size > 10000) fails.clear();
      const recent = (fails.get(key) || []).filter((x) => t - x < 60000);
      if (recent.length >= 5) return send(429, { error: 'too_many_attempts' });
      const u = users.get(email);
      dummy ??= await hashPassword('dummy');
      const ok = await checkPassword(String(b.password ?? '').slice(0, 128), u?.hash ?? dummy);
      if (!u || !ok) { fails.set(key, [...recent, t]); return send(401, { error: 'bad_credentials' }); }
      fails.delete(key);
      return send(200, { token: issue(u), user: view(u) });
    }
    if (route === 'GET /me') {
      const c = verifyToken(bearer(req), secret, now());
      const u = c && [...users.values()].find((x) => x.id === c.sub);
      return u ? send(200, { user: view(u) }) : send(401, { error: 'bad_token' });
    }
    // Ручне надання тарифу. У продакшені його має викликати лише billing-service після перевірки квитанції магазину.
    if (route === 'POST /billing/grant') {
      if (!adminToken || !same(bearer(req), adminToken)) return send(401, { error: 'unauthorized' });
      const u = users.get(email);
      if (!u) return send(404, { error: 'no_user' });
      if (!Object.hasOwn(PLANS, b.tier) || b.tier === 'free' || !Number.isInteger(b.days) || b.days < 1 || b.days > 3660) return send(400, { error: 'bad_input' });
      const t = Math.floor(now() / 1000);
      u.tier = b.tier; u.until = Math.max(t, u.until) + b.days * 86400; save();
      return send(200, { user: view(u) });
    }
    if (route === 'POST /me/password' || route === 'POST /me/delete') {
      const c = verifyToken(bearer(req), secret, now());
      const u = c && [...users.values()].find((x) => x.id === c.sub);
      if (!u) return send(401, { error: 'bad_token' });
      const key = `${req.socket.remoteAddress}|${u.email}`, t = now();
      const recent = (fails.get(key) || []).filter((x) => t - x < 60000);
      if (recent.length >= 5) return send(429, { error: 'too_many_attempts' });
      if (!(await checkPassword(String(b.password ?? '').slice(0, 128), u.hash))) { fails.set(key, [...recent, t]); return send(401, { error: 'bad_credentials' }); }
      if (route.endsWith('/delete')) { users.delete(u.email); save(); return send(200, { ok: true }); }
      if (typeof b.newPassword !== 'string' || b.newPassword.length < 8 || b.newPassword.length > 128) return send(400, { error: 'bad_input' });
      u.hash = await hashPassword(b.newPassword); save();
      return send(200, { ok: true });
    }
    send(404, { error: 'not_found' });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createAccountServer({ secret: process.env.ACCOUNT_SECRET, adminToken: process.env.ADMIN_TOKEN, file: process.env.DATA_FILE || 'accounts.json' });
  const port = Number(process.env.PORT) || 8790;
  server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`TogetherCast accounts: http://127.0.0.1:${port}`));
}

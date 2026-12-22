import http from 'node:http';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { verifyToken } from '../../packages/authentication/index.js';
import { PLANS, tierOf } from '../../packages/shared-types/plans.js';
import { parse } from '../../packages/shared-protocol/index.js';

const FILES = {
  '/': { url: new URL('../../apps/web/index.html', import.meta.url), type: 'text/html; charset=utf-8' },
  '/quality.js': { url: new URL('../../packages/quality-engine/index.js', import.meta.url), type: 'text/javascript; charset=utf-8' },
};
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Короткострокові TURN-ключі (coturn use-auth-secret): username = час_завершення:ідентифікатор.
export function turnCredentials(secret, user, ttl = 3600, now = Date.now()) {
  const username = `${Math.floor(now / 1000) + ttl}:${user}`;
  return { username, credential: createHmac('sha1', secret).update(username).digest('base64') };
}
// Захист від міжсайтових підключень: сторінка іншого сайту не може відкрити WebSocket до локального сервера.
const originOk = (req, allowed) => {
  const o = req.headers.origin;
  if (!o || o.startsWith('chrome-extension://') || allowed.includes(o)) return true; // застосунки без Origin, розширення
  try { return new URL(o).host === req.headers.host; } catch { return false; }
};
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

export function createServer({ maxPeers, accountSecret = process.env.ACCOUNT_SECRET, allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean), lan = false, stun = process.env.STUN_URL || 'stun:stun.l.google.com:19302', turnUrl = process.env.TURN_URL, turnSecret = process.env.TURN_SECRET } = {}) {
  const ice = (id) => [{ urls: stun }, ...(turnUrl && turnSecret ? [{ urls: turnUrl, ...turnCredentials(turnSecret, id) }] : [])];
  const rooms = new Map();
  const server = http.createServer(async (req, res) => {
    const f = FILES[req.url.split('?')[0]];
    if (!f) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': f.type }).end(await readFile(f.url));
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024,
    verifyClient: ({ req }, done) => (originOk(req, allowedOrigins) ? done(true) : done(false, 403, 'Forbidden')) });
  const all = (room, m) => room.peers.forEach((p) => send(p, m));
  const roster = (room) => all(room, { type: 'roster', host: room.host, controllers: [...room.controllers], peers: [...room.peers].map(([id, p]) => ({ id, name: p.name })) });
  const addresses = () => lan ? Object.values(os.networkInterfaces()).flat()
    .filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address) : [];

  function enter(ws, room, name) {
    ws.room = room; ws.name = name; ws.id = String(++room.seq);
    room.peers.set(ws.id, ws);
    room.host ??= ws.id;
    const s = room.state;
    const state = s && { ...s, time: s.playing ? s.time + ((Date.now() - s.at) / 1000) * s.rate : s.time };
    send(ws, { type: 'joined', id: ws.id, code: room.code, token: room.token, lan: addresses(), ice: ice(ws.id), tier: room.tier, limits: room.limits, state });
    roster(room);
    send(ws, { type: 'queue', items: room.queue });
  }

  wss.on('connection', (ws) => {
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      const now = Date.now(); // обмеження: сплеск до 200 повідомлень, далі 50 на секунду
      ws.tokens = Math.min(200, (ws.tokens ?? 200) + ((now - (ws.last ?? now)) / 1000) * 50); ws.last = now;
      if (ws.tokens < 1) return ws.close(1008, 'rate_limited');
      ws.tokens -= 1;
      const m = parse(raw);
      const fail = (error) => send(ws, { type: 'error', error });
      if (!m) return fail('bad_message');
      if (m.type === 'ping') return send(ws, { type: 'pong' });
      const room = ws.room;
      if (m.type === 'create' || m.type === 'join') {
        if (room) return fail('already_in_room');
        if (m.type === 'create') {
          if (rooms.size >= 100) return fail('server_full');
          let tier = 'free';
          if (m.auth) {
            const c = accountSecret && verifyToken(m.auth, accountSecret);
            if (!c) return fail('bad_auth');
            if (c.until * 1000 > Date.now()) tier = tierOf(c.tier);
          }
          const fresh = { code: randomBytes(4).toString('hex').toUpperCase(), token: randomBytes(16).toString('hex'), peers: new Map(), seq: 0, host: null, state: null, controllers: new Set(), queue: [], tier, limits: PLANS[tier] };
          rooms.set(fresh.code, fresh);
          return enter(ws, fresh, m.name);
        }
        const target = rooms.get(m.code);
        if (!target || !same(target.token, m.token)) return fail('bad_invite');
        if (target.peers.size >= (maxPeers ?? target.limits.maxPeers)) return fail('room_full');
        return enter(ws, target, m.name);
      }
      if (!room) return fail('not_in_room');
      if (m.type === 'chat') return all(room, { type: 'chat', from: ws.name, text: m.text });
      if (m.type === 'sync') {
        if (ws.id !== room.host && !room.controllers.has(ws.id)) return fail('host_only');
        room.state = { url: m.url, playing: m.playing, time: m.time, rate: m.rate, at: Date.now() };
        return room.peers.forEach((p) => p !== ws && send(p, { type: 'sync', ...room.state }));
      }
      const isHost = ws.id === room.host, can = isHost || room.controllers.has(ws.id);
      if (m.type === 'grant' || m.type === 'kick') {
        const t = room.peers.get(m.to);
        if (!isHost) return fail('host_only');
        if (!t || t.id === room.host) return fail('bad_target');
        if (m.type === 'kick') { send(t, { type: 'kicked' }); return t.close(4000, 'kicked'); }
        m.allow ? room.controllers.add(t.id) : room.controllers.delete(t.id);
        return roster(room);
      }
      if (m.type === 'queue_add') {
        if (room.queue.length >= 50) return fail('queue_full');
        room.queue.push({ url: m.url, by: ws.name });
        return all(room, { type: 'queue', items: room.queue });
      }
      if (m.type === 'queue_remove' || m.type === 'queue_next') {
        if (!can) return fail('not_allowed');
        if (m.type === 'queue_remove') {
          if (m.index >= room.queue.length) return fail('bad_index');
          room.queue.splice(m.index, 1);
        } else {
          const next = room.queue.shift();
          if (!next) return fail('queue_empty');
          room.state = { url: next.url, playing: false, time: 0, rate: 1, at: Date.now() };
          all(room, { type: 'sync', ...room.state });
        }
        return all(room, { type: 'queue', items: room.queue });
      }
      const peer = room.peers.get(m.to);
      const voice = m.data.voice === true; // голосові сигнали ходять між будь-якими учасниками, але лише на тарифах із голосом
      if (voice && !room.limits.voice) return fail('voice_not_allowed');
      if (!peer || peer === ws || (!voice && ws.id !== room.host && m.to !== room.host)) return fail('bad_target');
      send(peer, { type: 'signal', from: ws.id, data: m.data });
    });
    ws.on('close', () => {
      const room = ws.room;
      if (!room) return;
      room.peers.delete(ws.id);
      room.controllers.delete(ws.id);
      if (!room.peers.size) return rooms.delete(room.code);
      if (room.host === ws.id) room.host = room.peers.keys().next().value;
      roster(room);
    });
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lan = process.argv.includes('--lan');
  const port = Number(process.env.PORT) || 8787;
  createServer({ lan }).listen(port, process.env.HOST || (lan ? '0.0.0.0' : '127.0.0.1'), () => console.log(`TogetherCast: http://localhost:${port}`));
}

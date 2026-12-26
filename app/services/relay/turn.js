// Мінімальний TURN-сервер (RFC 5766, лише UDP) з тимчасовими ключами.
import dgram from 'node:dgram';
import { createHash, createHmac, randomBytes } from 'node:crypto';

const MAGIC = Buffer.from('2112a442', 'hex'), REALM = 'togethercast';
export const isPrivate = (ip) => /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|2(2[4-9]|[345]\d)\.)/.test(ip);
const attr = (type, v) => { const b = Buffer.alloc(4 + Math.ceil(v.length / 4) * 4); b.writeUInt16BE(type, 0); b.writeUInt16BE(v.length, 2); v.copy(b, 4); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const xor = (ip, port) => { const b = Buffer.from([0, 1, 0, 0, ...ip.split('.').map(Number)]); b.writeUInt16BE(port ^ 0x2112, 2); for (let i = 0; i < 4; i++) b[4 + i] ^= MAGIC[i]; return b; };
const unxor = (b) => b?.length === 8 && b[1] === 1 ? { ip: [0, 1, 2, 3].map((i) => b[4 + i] ^ MAGIC[i]).join('.'), port: b.readUInt16BE(2) ^ 0x2112 } : null;
function message(type, tid, attrs, key) {
  const body = Buffer.concat(attrs), head = Buffer.alloc(4);
  head.writeUInt16BE(type, 0); head.writeUInt16BE(body.length + (key ? 24 : 0), 2);
  const msg = Buffer.concat([head, MAGIC, tid, body]);
  return key ? Buffer.concat([msg, attr(8, createHmac('sha1', key).update(msg).digest())]) : msg;
}

export async function createTurn({ secret, port = 3478, lanIp, publicIp, allowLocal, openPort = async () => {}, closePort = () => {}, ports = [49160, 49219] }) {
  const allocs = new Map(), used = new Set(), nonce = Buffer.from(randomBytes(12).toString('hex'));
  const main = dgram.createSocket('udp4');
  const reply = (to, buf) => main.send(buf, to.port, to.address, () => {});
  // Куди справді слати: чужі приватні адреси заборонені, щоб через ретранслятор не дістатися домашньої мережі.
  const route = ({ ip, port: p }) => {
    if (ip === publicIp() || ip === lanIp) return used.has(p) || (ip === lanIp && allowLocal(p)) ? { ip: lanIp, port: p } : null;
    return isPrivate(ip) ? null : { ip, port: p };
  };
  const free = (id) => { const a = allocs.get(id); if (!a) return; allocs.delete(id); used.delete(a.port); a.sock.close(); closePort(a.port); };
  async function allocate(id, client, user) {
    for (let p = ports[0]; p <= ports[1]; p++) {
      if (used.has(p)) continue;
      used.add(p);
      const sock = dgram.createSocket('udp4');
      try {
        await new Promise((res, rej) => { sock.once('error', rej); sock.bind(p, res); });
        await openPort(p);
      } catch { try { sock.close(); } catch {} used.delete(p); continue; }
      const a = { sock, port: p, user, client, perms: new Map(), chans: new Map(), until: Date.now() + 600000 };
      sock.on('error', () => {});
      sock.on('message', (data, r) => {
        const from = r.address === lanIp && used.has(r.port) ? publicIp() : r.address;
        if (!(a.perms.get(from) > Date.now()) || !route({ ip: from, port: r.port })) return;
        const ch = [...a.chans].find(([, c]) => c.ip === from && c.port === r.port);
        if (ch) { const h = Buffer.alloc(4); h.writeUInt16BE(ch[0], 0); h.writeUInt16BE(data.length, 2); reply(client, Buffer.concat([h, data])); }
        else reply(client, message(0x17, randomBytes(12), [attr(0x12, xor(from, r.port)), attr(0x13, data)]));
      });
      allocs.set(id, a);
      return a;
    }
    return null;
  }
  const relay = (a, peer, data) => { const to = peer && a.perms.get(peer.ip) > Date.now() && route(peer); if (to) a.sock.send(data, to.port, to.ip, () => {}); };
  const pending = new Set();
  main.on('message', async (m, client) => {
    const id = `${client.address}:${client.port}`, a = allocs.get(id);
    if (m.length >= 4 && m[0] >> 6 === 1) return a && relay(a, a.chans.get(m.readUInt16BE(0)), m.subarray(4, 4 + m.readUInt16BE(2)));
    if (m.length < 20 || !m.subarray(4, 8).equals(MAGIC)) return;
    const type = m.readUInt16BE(0), tid = m.subarray(8, 20), list = [];
    for (let i = 20; i + 4 <= m.length;) { const t = m.readUInt16BE(i), n = m.readUInt16BE(i + 2); list.push([t, m.subarray(i + 4, i + 4 + n), i]); i += 4 + Math.ceil(n / 4) * 4; }
    const get = (t) => list.find((x) => x[0] === t)?.[1];
    if (type === 0x01) return reply(client, message(0x101, tid, [attr(0x20, xor(client.address, client.port))]));
    if (type === 0x16) return a && get(0x13) && relay(a, unxor(get(0x12)), get(0x13));
    if (![3, 4, 8, 9].includes(type)) return;
    const fail = (code, extra = []) => reply(client, message(type | 0x110, tid, [attr(9, Buffer.from([0, 0, code / 100 | 0, code % 100])), ...extra]));
    const user = get(6)?.toString(), mi = list.find((x) => x[0] === 8);
    const key = user && createHash('md5').update(`${user}:${REALM}:${createHmac('sha1', secret).update(user).digest('base64')}`).digest();
    let ok = false;
    if (key && mi && Number(user.split(':')[0]) * 1000 > Date.now()) {
      const signed = Buffer.from(m.subarray(0, mi[2])); signed.writeUInt16BE(mi[2] + 4, 2);
      ok = createHmac('sha1', key).update(signed).digest().equals(mi[1]);
    }
    if (!ok) return fail(401, [attr(0x14, Buffer.from(REALM)), attr(0x15, nonce)]);
    const done = (attrs = []) => reply(client, message(type | 0x100, tid, attrs, key));
    if (type === 3) {
      if (pending.has(id)) return;
      if (a) return fail(437);
      if (allocs.size + pending.size >= 60) return fail(486);
      pending.add(id);
      const n = await allocate(id, client, user);
      pending.delete(id);
      return n ? done([attr(0x16, xor(publicIp(), n.port)), attr(0x20, xor(client.address, client.port)), attr(0x0d, u32(600))]) : fail(508);
    }
    if (!a || a.user !== user) return fail(437);
    if (type === 4) {
      const life = Math.min(get(0x0d)?.readUInt32BE(0) ?? 600, 3600);
      if (life) a.until = Date.now() + life * 1000; else free(id);
      return done([attr(0x0d, u32(life))]);
    }
    const peers = list.filter((x) => x[0] === 0x12).map((x) => unxor(x[1])).filter(Boolean);
    if (!peers.length) return fail(400);
    if (peers.some((p) => p.ip !== publicIp() && p.ip !== lanIp && isPrivate(p.ip))) return fail(403);
    peers.forEach((p) => a.perms.set(p.ip, Date.now() + 300000));
    if (type === 9) { const ch = get(0x0c)?.readUInt16BE(0); if (!(ch >= 0x4000 && ch < 0x8000)) return fail(400); a.chans.set(ch, peers[0]); }
    done();
  });
  await new Promise((res, rej) => { main.once('error', rej); main.bind(port, res); });
  main.on('error', () => {});
  const sweep = setInterval(() => allocs.forEach((a, id) => a.until < Date.now() && free(id)), 15000).unref();
  return { port, active: () => [...used], stop: () => { clearInterval(sweep); [...allocs.keys()].forEach(free); main.close(); } };
}

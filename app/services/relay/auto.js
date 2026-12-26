// Автовизначення мережі: локальна й публічна IP, відкриття портів на роутері через UPnP.
import dgram from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { createTurn, isPrivate } from './turn.js';

const udp = (host, port, data, parse, connectOnly) => new Promise((resolve) => {
  const s = dgram.createSocket('udp4');
  const end = (v) => { clearTimeout(t); try { s.close(); } catch {} resolve(v); };
  const t = setTimeout(() => end(null), 3000);
  s.on('error', () => end(null));
  if (connectOnly) return s.connect(port, host, () => end(s.address().address));
  s.on('message', (m, r) => { const v = parse(m, r); if (v) end(v); });
  s.send(data, port, host, (e) => e && end(null));
});
export function stunIp(host = 'stun.l.google.com', port = 19302) {
  const req = Buffer.concat([Buffer.from('000100002112a442', 'hex'), randomBytes(12)]);
  return udp(host, port, req, (m) => {
    for (let i = 20; i + 12 <= m.length; i += 4 + Math.ceil(m.readUInt16BE(i + 2) / 4) * 4)
      if (m.readUInt16BE(i) === 0x20) return [0, 1, 2, 3].map((k) => m[i + 8 + k] ^ m[4 + k]).join('.');
  });
}
export async function findRouter(host = '239.255.255.250', port = 1900) {
  const ask = `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n`;
  const location = await udp(host, port, ask, (m, r) => isPrivate(r.address) && String(m).match(/^location:\s*(http:\/\/\S+)/im)?.[1]);
  if (!location) return null;
  const xml = await (await fetch(location, { signal: AbortSignal.timeout(4000) })).text();
  for (const block of xml.split('<service>').slice(1)) {
    const type = block.match(/<serviceType>([^<]*WAN(?:IP|PPP)Connection:\d)</)?.[1], path = block.match(/<controlURL>([^<]+)</)?.[1];
    if (!type || !path) continue;
    const url = new URL(path, location);
    return async (action, args = {}) => {
      const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${type}">${Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
      const res = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${type}#${action}"` }, signal: AbortSignal.timeout(4000) });
      const text = await res.text();
      if (!res.ok) throw new Error(`роутер відхилив ${action}`);
      return text;
    };
  }
  return null;
}
export async function startRelay({ port = 3478, lan, getPublic = stunIp, router = findRouter } = {}) {
  const lanIp = lan || (await udp('8.8.8.8', 53, null, null, true));
  let publicIp = await getPublic();
  if (!lanIp || !publicIp) return { reason: 'немає доступу до інтернету або UDP заблоковано' };
  let soap = null;
  const direct = lanIp === publicIp;
  if (!direct) {
    soap = await router().catch(() => null);
    if (!soap) return { reason: 'роутер не відповідає на UPnP (увімкніть UPnP в налаштуваннях роутера)' };
    const wan = (await soap('GetExternalIPAddress').catch(() => '')).match(/<NewExternalIPAddress>([^<]+)</)?.[1];
    if (wan !== publicIp) return { reason: 'провайдер не дає публічної IP-адреси (CGNAT) або перед роутером є ще один' };
  }
  const map = async (p) => {
    if (!soap) return;
    const args = (lease) => ({ NewRemoteHost: '', NewExternalPort: p, NewProtocol: 'UDP', NewInternalPort: p, NewInternalClient: lanIp, NewEnabled: 1, NewPortMappingDescription: 'TogetherCast', NewLeaseDuration: lease });
    await soap('AddPortMapping', args(3600)).catch(() => soap('AddPortMapping', args(0)));
  };
  const unmap = (p) => soap?.('DeletePortMapping', { NewRemoteHost: '', NewExternalPort: p, NewProtocol: 'UDP' }).catch(() => {});
  const secret = randomBytes(32).toString('hex'), hostPorts = new Set();
  try {
    await map(port);
    const turn = await createTurn({ secret, port, lanIp, publicIp: () => publicIp, allowLocal: (p) => hostPorts.has(p), openPort: map, closePort: unmap });
    const renew = setInterval(async () => { publicIp = (await getPublic()) || publicIp; for (const p of [port, ...turn.active()]) await map(p).catch(() => {}); }, 1200000).unref();
    return { secret, lanIp, url: () => `turn:${publicIp}:${port}`, allow: (p) => hostPorts.add(p),
      stop: async () => { clearInterval(renew); turn.stop(); await unmap(port); } };
  } catch (e) { await unmap(port); return { reason: e.message }; }
}

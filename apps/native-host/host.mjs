// Native Messaging host: формат повідомлень Chrome = 4 байти довжини (LE) + JSON.
import { readFileSync } from 'node:fs';
const MAX = 64 * 1024, VERSION = '0.1.0';
const allowed = readFileSync(new URL('allowed-origin.txt', import.meta.url), 'utf8').trim();
if (process.argv[2] !== allowed) { console.error('origin not allowed'); process.exit(2); }
const reply = (m) => {
  const b = Buffer.from(JSON.stringify({ v: 1, ...m })), h = Buffer.alloc(4);
  h.writeUInt32LE(b.length);
  process.stdout.write(Buffer.concat([h, b]));
};
const TYPES = {
  hello: () => ({ type: 'hello_ok', app: 'TogetherCast Native Host', version: VERSION }),
  ping: () => ({ type: 'pong' }),
};
function handle(raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return reply({ type: 'error', error: 'bad_json' }); }
  const id = typeof m?.id === 'string' && m.id.length <= 64 ? m.id : undefined;
  if (m?.v !== 1 || !id || !Object.hasOwn(TYPES, m.type)) return reply({ id, type: 'error', error: 'bad_message' });
  reply({ id, ...TYPES[m.type](m) });
}
let buf = Buffer.alloc(0);
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= 4) {
    const n = buf.readUInt32LE(0);
    if (n > MAX) { console.error('message too large'); process.exit(3); }
    if (buf.length < 4 + n) break;
    const raw = buf.subarray(4, 4 + n).toString('utf8');
    buf = buf.subarray(4 + n);
    handle(raw);
  }
});
process.stdin.on('end', () => process.exit(0));

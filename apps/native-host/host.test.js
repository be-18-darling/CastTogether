import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const origin = readFileSync(new URL('allowed-origin.txt', import.meta.url), 'utf8').trim();
const frame = (o) => { const b = Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)), h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); };
// NATIVE_HOST_DLL=<шлях до TogetherCast.NativeHost.dll> перевіряє версію на C# тими самими тестами
const run = (arg = origin) => (process.env.NATIVE_HOST_DLL
  ? spawn('dotnet', [process.env.NATIVE_HOST_DLL, arg])
  : spawn('node', [new URL('host.mjs', import.meta.url).pathname, arg]));
const read = async (p) => { let b = Buffer.alloc(0); while (b.length < 4 || b.length < 4 + b.readUInt32LE(0)) b = Buffer.concat([b, (await once(p.stdout, 'data'))[0]]); return JSON.parse(b.subarray(4, 4 + b.readUInt32LE(0))); };

test('hello, ping, невалідні повідомлення', async () => {
  const p = run();
  p.stdin.write(frame({ v: 1, id: 'a', type: 'hello' }));
  assert.deepEqual((await read(p)).type, 'hello_ok');
  p.stdin.write(frame({ v: 1, id: 'b', type: 'ping' }));
  assert.equal((await read(p)).type, 'pong');
  for (const bad of [{ v: 1, id: 'c', type: 'rm -rf' }, { v: 2, id: 'd', type: 'ping' }, { v: 1, type: 'ping' }, 'не json']) {
    p.stdin.write(frame(bad));
    assert.equal((await read(p)).type, 'error');
  }
  p.stdin.end(); await once(p, 'exit');
});
test('чужий origin і завеликі повідомлення відхиляються', async () => {
  const a = run('chrome-extension://evil/'); const [c1] = await once(a, 'exit'); assert.equal(c1, 2);
  const b = run(); b.stdin.write(Buffer.from([0xff, 0xff, 0xff, 0x7f])); const [c2] = await once(b, 'exit'); assert.equal(c2, 3);
});
test('manifest: MV3, мінімальні дозволи, ID збігається з allowed-origin', () => {
  const m = JSON.parse(readFileSync(new URL('../chrome-extension/manifest.json', import.meta.url)));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual([...m.permissions].sort(), ['activeTab', 'nativeMessaging', 'scripting']);
  assert.equal(m.host_permissions, undefined);
  const hex = createHash('sha256').update(Buffer.from(m.key, 'base64')).digest('hex').slice(0, 32);
  assert.equal(origin, `chrome-extension://${[...hex].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('')}/`);
});

// Режим «Лише TURN» і три учасники через справжній coturn: перевіряє і сумісність коротких TURN-ключів із coturn.
// Потрібні Linux, ffmpeg не потрібен, потрібен coturn (turnserver у PATH).
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { createServer } from '../../services/signaling-server/server.js';

process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs20.x';
const { default: chromium } = await import('@sparticuz/chromium');
const ip = execFileSync('hostname', ['-I']).toString().trim().split(' ')[0];
let log = '';
const turn = spawn('turnserver', ['-c', new URL('../../infrastructure/coturn/turnserver.conf', import.meta.url).pathname, '--use-auth-secret', '--static-auth-secret=turn-secret', '--realm=tc.test', `--listening-ip=${ip}`, `--relay-ip=${ip}`,
  '--listening-port=3478', '--no-tls', '--no-dtls', '--no-cli', '--min-port=50000', '--max-port=50200', '--log-file=stdout', '--simple-log', '-v']);
turn.stdout.on('data', (d) => { log += d; }); turn.stderr.on('data', (d) => { log += d; });
await sleep(1500);
const app = createServer({ stun: `stun:${ip}:3478`, turnUrl: `turn:${ip}:3478`, turnSecret: 'turn-secret' });
app.listen(0, '127.0.0.1'); await once(app, 'listening');
const base = `http://127.0.0.1:${app.address().port}/`;
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required'], executablePath: process.env.CHROME_PATH || (await chromium.executablePath()), headless: 'shell' });
const errors = [], ok = (t) => console.log('✓ ' + t);
const open = async (name) => {
  const p = await browser.newPage(); p.setDefaultTimeout(30000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await p.evaluateOnNewDocument(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0;
      setInterval(() => { x.fillStyle = `hsl(${(n++ * 7) % 360} 80% 50%)`; x.fillRect(0, 0, 640, 360); }, 33);
      return c.captureStream(30);
    };
  });
  await p.goto(base); await p.type('#name', name); await p.click('#relay');
  return p;
};
const frames = (p) => p.$eval('#screen', (v) => v.getVideoPlaybackQuality().totalVideoFrames);
try {
  const [host, g1, g2] = [await open('Host'), await open('G1'), await open('G2')];
  await host.click('#create'); await host.waitForSelector('#room:not([hidden])');
  const link = await host.$eval('#link', (e) => e.textContent);
  await host.click('#share');
  for (const g of [g1, g2]) {
    await g.$eval('#invite', (e, v) => { e.value = v; }, link.split('#')[1]);
    await g.click('#join'); await g.waitForSelector('#room:not([hidden])');
  }
  ok('троє учасників у кімнаті');
  for (const [i, g] of [g1, g2].entries()) {
    await g.waitForFunction(() => { const v = document.querySelector('#screen'); return !v.hidden && v.videoWidth > 0; }, { timeout: 45000 });
    const a = await frames(g); await sleep(1500); const b = await frames(g);
    assert.ok(b > a + 5, `гість ${i + 1}: кадри не надходять (${a} → ${b})`);
  }
  ok('обидва гості отримують відео через relay');
  await host.waitForFunction(() => (document.querySelector('#stats').textContent.match(/TURN/g) || []).length === 2, { timeout: 30000 });
  assert.doesNotMatch(await host.$eval('#stats', (e) => e.textContent), /P2P/);
  ok('панель хоста: обидва з’єднання через TURN');
  assert.match(log, /allocat/i, 'coturn не бачив жодного виділення relay');
  ok('coturn прийняв короткострокові ключі й виділив relay-адреси');
  assert.deepEqual(errors, []);
  console.log('\nE2E TURN: усе пройшло');
} catch (e) {
  console.error('\nE2E TURN ПРОВАЛЕНО:', e.message, '\n--- coturn (останні рядки) ---\n' + log.split('\n').slice(-12).join('\n'));
  process.exitCode = 1;
} finally { await browser.close(); turn.kill(); app.close(); setTimeout(() => process.exit(), 200); }

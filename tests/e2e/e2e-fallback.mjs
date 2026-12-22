// Автоматичне перемикання P2P → TURN посеред сеансу. Спочатку з’єднання пряме; потім iptables блокує все UDP між браузерами,
// лишаючи відкритим лише coturn (порт 3478 і діапазон relay 61000–61100). Потрібні root, iptables і coturn.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { createServer } from '../../services/signaling-server/server.js';

process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs20.x';
const { default: chromium } = await import('@sparticuz/chromium');
const ip = execFileSync('hostname', ['-I']).toString().trim().split(' ')[0];
const rules = [
  ...[['--sport', '3478'], ['--dport', '3478'], ['--sport', '61000:61100'], ['--dport', '61000:61100']].map((r) => ['OUTPUT', '-p', 'udp', '-d', ip, ...r, '-j', 'ACCEPT']),
  ['OUTPUT', '-p', 'udp', '-d', ip, '-j', 'DROP'], ['OUTPUT', '-p', 'udp', '-d', '127.0.0.1', '-j', 'DROP'],
];
const block = () => rules.forEach((r) => execFileSync('iptables', ['-A', ...r]));
const unblock = () => [...rules].reverse().forEach((r) => { try { execFileSync('iptables', ['-D', ...r], { stdio: 'ignore' }); } catch { /* не було */ } });
unblock();
const turn = spawn('turnserver', ['-c', new URL('../../infrastructure/coturn/turnserver.conf', import.meta.url).pathname, '--use-auth-secret', '--static-auth-secret=turn-secret', '--realm=tc.test',
  `--listening-ip=${ip}`, `--relay-ip=${ip}`, '--no-tls', '--no-dtls', '--min-port=61000', '--max-port=61100', '--log-file=stdout', '--simple-log']);
await sleep(1500);
const app = createServer({ stun: `stun:${ip}:3478`, turnUrl: `turn:${ip}:3478`, turnSecret: 'turn-secret' });
app.listen(0, '127.0.0.1'); await once(app, 'listening');
const base = `http://127.0.0.1:${app.address().port}/`;
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'], executablePath: process.env.CHROME_PATH || (await chromium.executablePath()), headless: 'shell' });
const errors = [], ok = (t) => console.log('✓ ' + t);
const open = async (name) => {
  const p = await browser.newPage(); p.setDefaultTimeout(30000); p.on('pageerror', (e) => errors.push(e.message));
  await p.evaluateOnNewDocument(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0;
      setInterval(() => { x.fillStyle = `hsl(${(n++ * 7) % 360} 80% 50%)`; x.fillRect(0, 0, 640, 360); }, 33);
      return c.captureStream(30);
    };
  });
  await p.goto(base); await p.type('#name', name); return p;
};
const frames = (p) => p.$eval('#screen', (v) => v.getVideoPlaybackQuality().totalVideoFrames);
const stats = (p) => p.$eval('#stats', (e) => e.textContent);
try {
  const host = await open('Host'), guest = await open('Guest');
  await host.click('#create'); await host.waitForSelector('#room:not([hidden])'); await host.click('#share');
  await guest.$eval('#invite', (e, v) => { e.value = v; }, (await host.$eval('#link', (e) => e.textContent)).split('#')[1]);
  await guest.click('#join'); await guest.waitForSelector('#room:not([hidden])');
  await guest.waitForFunction(() => { const v = document.querySelector('#screen'); return !v.hidden && v.videoWidth > 0; });
  await host.waitForFunction(() => /P2P|TURN/.test(document.querySelector('#stats').textContent), { timeout: 20000 });
  assert.match(await stats(host), /P2P/); ok('спочатку пряме з’єднання: ' + (await stats(host)).trim().split('|').pop().trim());

  block(); ok('пряму дорогу заблоковано, відкритий лише TURN');
  const t0 = Date.now(); let seen = false;
  for (;;) {
    await sleep(1500);
    const s = await stats(host).catch(() => '');
    const a = await frames(guest); await sleep(1500); const b = await frames(guest);
    if (/TURN/.test(s) && b > a + 10) { seen = true; break; }
    if (Date.now() - t0 > 120000) break;
  }
  assert.ok(seen, 'за 120 с з’єднання не перейшло на TURN: ' + (await stats(host)));
  assert.doesNotMatch(await stats(host), /P2P/);
  ok(`з’єднання само перейшло на TURN, відео йде (через ~${Math.round((Date.now() - t0) / 1000)} с)`);
  assert.deepEqual(errors, []); console.log('\nE2E перемикання P2P → TURN: усе пройшло');
} catch (e) { console.error('\nE2E перемикання ПРОВАЛЕНО:', e.message); process.exitCode = 1; }
finally { unblock(); await browser.close(); turn.kill(); app.close(); setTimeout(() => process.exit(), 200); }

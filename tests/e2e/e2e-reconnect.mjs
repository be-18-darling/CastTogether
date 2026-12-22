// Відновлення після обриву мережі: UDP між вкладками блокується через iptables (потрібні root і iptables),
// клієнт має сам виконати ICE restart, а після повернення мережі відео має піти знову.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { createServer } from '../../services/signaling-server/server.js';

process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs20.x';
const { default: chromium } = await import('@sparticuz/chromium');
const ip = execFileSync('hostname', ['-I']).toString().trim().split(' ')[0];
const rule = (dst) => ['OUTPUT', '-p', 'udp', '-d', dst, '-j', 'DROP'];
const block = () => [ip, '127.0.0.1'].forEach((d) => execFileSync('iptables', ['-I', ...rule(d)]));
const unblock = () => [ip, '127.0.0.1'].forEach((d) => { try { execFileSync('iptables', ['-D', ...rule(d)], { stdio: 'ignore' }); } catch { /* правила не було */ } });
unblock();
const app = createServer(); app.listen(0, '127.0.0.1'); await once(app, 'listening');
const base = `http://127.0.0.1:${app.address().port}/`;
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'], executablePath: process.env.CHROME_PATH || (await chromium.executablePath()), headless: 'shell' });
const errors = [], ok = (t) => console.log('✓ ' + t);
const open = async (name) => {
  const p = await browser.newPage(); p.setDefaultTimeout(30000); p.on('pageerror', (e) => errors.push(e.message));
  await p.evaluateOnNewDocument(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (d) { (window.__sent ||= []).push(String(d).slice(0, 140)); return send.call(this, d); };
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0;
      setInterval(() => { x.fillStyle = `hsl(${(n++ * 7) % 360} 80% 50%)`; x.fillRect(0, 0, 640, 360); }, 33);
      return c.captureStream(30);
    };
  });
  await p.goto(base); await p.type('#name', name); return p;
};
const frames = (p) => p.$eval('#screen', (v) => v.getVideoPlaybackQuality().totalVideoFrames);
const offers = (p) => p.evaluate(() => (window.__sent || []).filter((x) => x.includes('"type":"offer"')).length);
try {
  const host = await open('Host'), guest = await open('Guest');
  await host.click('#create'); await host.waitForSelector('#room:not([hidden])');
  await host.click('#share');
  await guest.$eval('#invite', (e, v) => { e.value = v; }, (await host.$eval('#link', (e) => e.textContent)).split('#')[1]);
  await guest.click('#join'); await guest.waitForSelector('#room:not([hidden])');
  await guest.waitForFunction(() => { const v = document.querySelector('#screen'); return !v.hidden && v.videoWidth > 0; });
  const a = await frames(guest); await sleep(1500); assert.ok((await frames(guest)) > a + 5); ok('трансляція йде');
  const before = await offers(host);

  block(); ok('UDP заблоковано, обрив мережі');
  await sleep(3000); const f1 = await frames(guest); await sleep(3000); const f2 = await frames(guest);
  assert.ok(f2 - f1 < 3, `відео продовжує йти попри блокування (${f2 - f1} кадрів)`); ok('відео зупинилось');
  const t0 = Date.now();
  while ((await offers(host)) <= before) { if (Date.now() - t0 > 90000) throw new Error('хост не запустив ICE restart за 90 с'); await sleep(1000); }
  ok(`хост автоматично запустив ICE restart через ~${Math.round((Date.now() - t0) / 1000)} с після обриву`);

  unblock(); ok('мережу повернено');
  const t1 = Date.now(); let g = await frames(guest);
  for (;;) {
    await sleep(1000); const n = await frames(guest);
    if (n > g + 10) break;
    g = n; if (Date.now() - t1 > 60000) throw new Error('відео не відновилось за 60 с після повернення мережі');
  }
  ok(`відео відновилось само через ~${Math.round((Date.now() - t1) / 1000)} с`);
  assert.deepEqual(errors, []); console.log('\nE2E відновлення: усе пройшло');
} catch (e) { console.error('\nE2E відновлення ПРОВАЛЕНО:', e.message); process.exitCode = 1; }
finally { unblock(); await browser.close(); app.close(); setTimeout(() => process.exit(), 200); }

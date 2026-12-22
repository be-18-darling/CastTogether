// Голосовий чат у справжньому Chromium зі штучним мікрофоном: троє учасників, незалежність від відео, вихід з голосу, тарифи.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { createServer } from '../../services/signaling-server/server.js';
import { createAccountServer } from '../../services/account-service/index.js';

process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs20.x';
const { default: chromium } = await import('@sparticuz/chromium');
const secret = 'voice-test-secret-123456', admin = 'voice-admin-token-123';
const acct = createAccountServer({ secret, adminToken: admin });
const app = createServer({ accountSecret: secret });
for (const s of [acct, app]) { s.listen(0, '127.0.0.1'); await once(s, 'listening'); }
const base = `http://127.0.0.1:${app.address().port}/`, acctBase = `http://127.0.0.1:${acct.address().port}`;
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  executablePath: process.env.CHROME_PATH || (await chromium.executablePath()), headless: 'shell',
});
const errors = [], ok = (t) => console.log('✓ ' + t);
const open = async (name) => {
  const p = await browser.newPage(); p.setDefaultTimeout(30000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await p.evaluateOnNewDocument(() => {
    const Orig = window.RTCPeerConnection; window.__pcs = [];
    window.RTCPeerConnection = function (...a) { const pc = new Orig(...a); window.__pcs.push(pc); return pc; };
    window.RTCPeerConnection.prototype = Orig.prototype;
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0;
      setInterval(() => { x.fillStyle = `hsl(${(n++ * 7) % 360} 80% 50%)`; x.fillRect(0, 0, 640, 360); }, 33);
      return c.captureStream(30);
    };
  });
  await p.goto(base); await p.type('#name', name);
  return p;
};
// пакети, отримані по аудіо-з’єднаннях (з’єднання без відео-приймачів)
const audio = (p) => p.evaluate(async () => {
  const out = [];
  for (const pc of window.__pcs) {
    if (pc.connectionState === 'closed' || !pc.getReceivers().some((r) => r.track.kind === 'audio')) continue;
    const st = [...(await pc.getStats()).values()].find((x) => x.type === 'inbound-rtp' && x.kind === 'audio');
    out.push(st?.packetsReceived ?? 0);
  }
  return out;
});
const until = async (fn, label, ms = 30000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('час очікування вичерпано: ' + label); await sleep(500); } };
const sum = (a) => a.reduce((x, y) => x + y, 0);
try {
  const free = await open('Free');                                   // без акаунта: голосу немає
  await free.click('#create'); await free.waitForSelector('#room:not([hidden])'); await free.click('#voice');
  await free.waitForFunction(() => document.querySelector('#status').textContent.includes('Plus'));
  assert.equal(await free.$eval('#mute', (e) => e.hidden), true); ok('Free: голос недоступний, клієнт про це повідомляє');

  const host = await open('Host'), g1 = await open('G1'), g2 = await open('G2');
  await host.$eval('#acct', (d) => { d.open = true; }); await host.$eval('#aurl', (e, v) => { e.value = v; }, acctBase);
  await host.type('#email', 'voice@x.com'); await host.type('#pass', 'password123'); await host.click('#reg');
  await host.waitForFunction(() => document.querySelector('#aout').textContent.includes('free'));
  const grant = await fetch(acctBase + '/billing/grant', { method: 'POST', headers: { authorization: 'Bearer ' + admin }, body: JSON.stringify({ email: 'voice@x.com', tier: 'pro', days: 30 }) });
  assert.equal(grant.status, 200);
  await host.click('#login'); await host.waitForFunction(() => document.querySelector('#aout').textContent.includes('pro'));
  await host.click('#create'); await host.waitForSelector('#room:not([hidden])');
  const invite = (await host.$eval('#link', (e) => e.textContent)).split('#')[1];
  for (const g of [g1, g2]) { await g.$eval('#invite', (e, v) => { e.value = v; }, invite); await g.click('#join'); await g.waitForSelector('#room:not([hidden])'); }
  ok('кімната Pro: троє учасників');

  for (const p of [host, g1, g2]) { await p.click('#voice'); await p.waitForSelector('#mute:not([hidden])'); }
  for (const [i, p] of [host, g1, g2].entries()) await until(async () => { const a = await audio(p); return a.length === 2 && a.every((n) => n > 20); }, `аудіо учасника ${i + 1}`);
  ok('усі троє чують один одного (по 2 аудіо-з’єднання, пакети надходять)');
  await host.waitForFunction(() => /G1/.test(document.querySelector('#voiceInfo').textContent) && /G2/.test(document.querySelector('#voiceInfo').textContent));
  ok('індикатор учасників у голосі');

  await host.click('#share'); await g1.waitForFunction(() => { const v = document.querySelector('#screen'); return !v.hidden && v.videoWidth > 0; });
  const before = sum(await audio(g1)); await host.click('#share'); await sleep(2500); const after = sum(await audio(g1));
  assert.ok(after > before + 20, `голос перервався після зупинки відео: ${before} → ${after}`);
  ok('відеотрансляцію увімкнено й зупинено, голос не перервався');

  const mics = await host.$$eval('#micSel option', (o) => o.map((x) => x.value));
  assert.ok(mics.length >= 2, 'список мікрофонів порожній');
  await host.select('#micSel', mics[1]);
  await host.waitForFunction(() => document.querySelector('#voice').textContent.includes('Вийти'));
  await until(async () => { const a = await audio(host); return a.length === 2 && a.every((n) => n > 20); }, 'аудіо після зміни мікрофона');
  ok(`вибір мікрофона (${mics.length - 1} пристроїв) перезапускає голос, звук іде`);
  await g2.click('#mute'); assert.match(await g2.$eval('#mute', (e) => e.textContent), /Увімкнути/); ok('вимкнення мікрофона');
  await g2.click('#voice');
  await host.waitForFunction(() => !/G2/.test(document.querySelector('#voiceInfo').textContent)); ok('вихід з голосу помічають інші');
  assert.deepEqual(errors, []);
  console.log('\nE2E голос: усе пройшло');
} catch (e) { console.error('\nE2E голос ПРОВАЛЕНО:', e.message); process.exitCode = 1; }
finally { await browser.close(); acct.close(); app.close(); setTimeout(() => process.exit(), 200); }

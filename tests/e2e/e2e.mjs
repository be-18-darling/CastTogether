// Наскрізний тест веб-клієнта у справжньому Chromium: дві вкладки, WebRTC, чат, синхронне відео, керування, черга, зміна хоста.
// Лише Linux (Chromium з @sparticuz/chromium) або вкажіть CHROME_PATH. Потрібен ffmpeg для тестового відео.
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { createServer } from '../../services/signaling-server/server.js';

process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs20.x';
const { default: chromium } = await import('@sparticuz/chromium');

const FILE = '/tmp/tc-test.webm';
if (!existsSync(FILE)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=60:s=320x180:r=10', '-c:v', 'libvpx', '-b:v', '150k', '-g', '10', FILE]);
const size = statSync(FILE).size;
const media = http.createServer((req, res) => { // з підтримкою Range, інакше перемотування неможливе
  const r = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const start = r ? +r[1] : 0, end = r && r[2] ? +r[2] : size - 1;
  res.writeHead(r ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(r && { 'content-range': `bytes ${start}-${end}/${size}` }) });
  createReadStream(FILE, { start, end }).pipe(res);
});
const app = createServer();
for (const s of [media, app]) { s.listen(0, '127.0.0.1'); await once(s, 'listening'); }
const base = `http://127.0.0.1:${app.address().port}/`, movieUrl = `http://127.0.0.1:${media.address().port}/v.webm`;

const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'],
  executablePath: process.env.CHROME_PATH || (await chromium.executablePath()), headless: 'shell',
});
const errors = [];
const open = async (name) => {
  const p = await browser.newPage();
  p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && console.log(`  [${name} console.error] ${m.text()}`));
  await p.evaluateOnNewDocument(() => { // журнал вихідних повідомлень для діагностики
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (d) { (window.__sent ||= []).push(String(d).slice(0, 120)); return send.call(this, d); };
  });
  await p.evaluateOnNewDocument(() => { // «екран» для тесту: полотно з рухомою картинкою
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360;
      const x = c.getContext('2d'); let n = 0;
      setInterval(() => { x.fillStyle = `hsl(${(n++ * 7) % 360} 80% 50%)`; x.fillRect(0, 0, 640, 360); }, 33);
      return c.captureStream(30);
    };
  });
  return p;
};
const ok = (t) => console.log('✓ ' + t);
const movie = (p, fn, arg) => p.evaluate(fn, arg);
try {
  const p1 = await open('host'), p2 = await open('guest');
  await p1.goto(base); await p1.type('#name', 'Host'); await p1.click('#create');
  await p1.waitForSelector('#room:not([hidden])');
  const link = await p1.$eval('#link', (e) => e.textContent);
  assert.match(link, /#[0-9A-F]{8}\.[0-9a-f]{32}$/); ok('кімнату створено, запрошення: ' + link.split('#')[0]);

  await p1.click('#share');
  await p1.waitForFunction(() => document.querySelector('#share').textContent.includes('Зупинити'));
  await p2.goto(link); await p2.type('#name', 'Guest'); await p2.click('#join');
  await p2.waitForSelector('#room:not([hidden])'); ok('глядач приєднався');

  await p2.waitForFunction(() => { const v = document.querySelector('#screen'); return !v.hidden && v.videoWidth > 0; }, { timeout: 30000 });
  const f1 = await p2.$eval('#screen', (v) => v.getVideoPlaybackQuality().totalVideoFrames); await sleep(1500);
  const f2 = await p2.$eval('#screen', (v) => v.getVideoPlaybackQuality().totalVideoFrames);
  assert.ok(f2 > f1 + 5, `кадри не надходять: ${f1} → ${f2}`); ok(`WebRTC: трансляція екрана йде (${f2 - f1} кадрів за 1,5 с)`);

  await p1.waitForFunction(() => /P2P|TURN/.test(document.querySelector('#stats').textContent), { timeout: 20000 });
  const stats = await p1.$eval('#stats', (e) => e.textContent);
  assert.match(stats, /P2P/); assert.match(stats, /авто/);
  await p1.waitForFunction(() => /[1-9]\d* кбіт/.test(document.querySelector('#stats').textContent), { timeout: 20000 });
  const kbps = +/(\d+) кбіт/.exec(await p1.$eval('#stats', (e) => e.textContent))[1];
  assert.ok(kbps > 0 && kbps <= 1600, `біт-рейт ${kbps} кбіт/с поза межею рівня 480p30 (1000)`);
  ok(`панель статистики працює, біт-рейт у межах рівня: ${(await p1.$eval('#stats', (e) => e.textContent)).trim()}`);

  await p2.type('#text', 'привіт'); await p2.keyboard.press('Enter');
  await p1.waitForFunction(() => document.querySelector('#log').textContent.includes('Guest: привіт')); ok('чат');

  await p1.type('#url', movieUrl); await p1.click('#load');
  await p2.waitForFunction(() => document.querySelector('#movie').src.includes('v.webm') && document.querySelector('#movie').readyState >= 2);
  await movie(p1, () => document.querySelector('#movie').play());
  await p2.waitForFunction(() => !document.querySelector('#movie').paused && document.querySelector('#movie').currentTime > 0.5); ok('синхронний Play');
  await movie(p1, () => { document.querySelector('#movie').currentTime = 12; });
  await p2.waitForFunction(() => Math.abs(document.querySelector('#movie').currentTime - 12) < 2.5); ok('синхронний Seek');
  await movie(p1, () => document.querySelector('#movie').pause());
  await p2.waitForFunction(() => document.querySelector('#movie').paused); ok('синхронна Pause');

  await p1.evaluate(() => [...document.querySelectorAll('#people button')].find((b) => b.textContent === 'Дати керування').click());
  await p2.waitForFunction(() => !document.querySelector('#qnext').hidden); ok('керування передано гостю');
  await sleep(1000); // вікно придушення ехо після попередньої команди хоста (800 мс)
  await movie(p2, () => { document.querySelector('#movie').currentTime = 30; });
  await p1.waitForFunction(() => Math.abs(document.querySelector('#movie').currentTime - 30) < 2);
  await sleep(2500); // перевірка відсутності зациклення команд
  const t = await Promise.all([p1, p2].map((p) => p.$eval('#movie', (m) => [m.paused, Math.round(m.currentTime)])));
  assert.deepEqual(t, [[true, 30], [true, 30]]); ok('керування гостя працює, без зациклення');

  await p2.type('#qurl', movieUrl + '?2'); await p2.click('#qadd');
  await p1.waitForFunction(() => document.querySelectorAll('#queue li').length === 1);
  await p1.click('#qnext');
  await p2.waitForFunction(() => document.querySelector('#movie').src.endsWith('?2'));
  await p1.waitForFunction(() => document.querySelector('#movie').src.endsWith('?2')); ok('черга й перехід до наступного відео');

  await p1.close();
  await p2.waitForFunction(() => !document.querySelector('#hostTools').hidden && document.querySelector('#people').textContent.includes('(хост)'));
  ok('хост пішов, роль хоста перейшла до гостя');
  assert.deepEqual(errors, [], 'необроблені помилки сторінок: ' + errors.join('; '));
  console.log('\nE2E: усе пройшло');
} catch (e) {
  console.error('\nE2E ПРОВАЛЕНО:', e.message);
  for (const p of await browser.pages()) console.error('  надіслано:', await p.evaluate(() => (window.__sent || []).filter((x) => !x.includes('signal')).slice(-4)).catch(() => '?'), 'відео:', await p.evaluate(() => { const m = document.querySelector('#movie'); return [m.paused, m.currentTime]; }).catch(() => '?'));
  for (const p of await browser.pages()) console.error('  сторінка', p.url(), '→', (await p.$eval('#status', (s) => s.textContent).catch(() => '')) || '(без статусу)');
  process.exitCode = 1;
} finally { await browser.close(); media.close(); app.close(); setTimeout(() => process.exit(), 200); }

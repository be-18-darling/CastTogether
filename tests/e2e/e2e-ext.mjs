// Логіка розширення Chrome (background.js + content.js) у справжньому Chromium. API chrome.* замінено заглушками,
// сервер і браузерні події справжні. Реальне завантаження розширення в Chrome цей тест не перевіряє.
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { createServer } from '../../services/signaling-server/server.js';

process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs20.x';
const { default: chromium } = await import('@sparticuz/chromium');
const FILE = '/tmp/tc-test.webm';
if (!existsSync(FILE)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=60:s=320x180:r=10', '-c:v', 'libvpx', '-b:v', '150k', '-g', '10', FILE]);
const size = statSync(FILE).size;
const media = http.createServer((req, res) => {
  if (req.url.startsWith('/blank.html')) return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><video id="v" src="/v.webm" muted></video>');
  const r = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const start = r ? +r[1] : 0, end = r && r[2] ? +r[2] : size - 1;
  res.writeHead(r ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(r && { 'content-range': `bytes ${start}-${end}/${size}` }) });
  createReadStream(FILE, { start, end }).pipe(res);
});
media.listen(0, '127.0.0.1'); await once(media, 'listening');
const mediaOrigin = `http://127.0.0.1:${media.address().port}`;
const app = createServer({ allowedOrigins: [mediaOrigin] }); // сторінка-заглушка має чужий Origin, тож дозволяємо його явно
app.listen(0, '127.0.0.1'); await once(app, 'listening');
const base = `http://127.0.0.1:${app.address().port}/`;

const ext = new URL('../../apps/chrome-extension/', import.meta.url);
const [bgSrc, ctSrc] = ['background.js', 'content.js'].map((f) => readFileSync(new URL(f, ext), 'utf8'));
const STUB = `
  const L = { bg: [], ct: [] }; window.__L = L; window.__who = 'bg';
  window.__popup = (m) => new Promise((res) => { for (const fn of L.bg) if (fn(m, { id: 'ext' }, res) === true) return; });
  window.chrome = {
    runtime: { id: 'ext', getManifest: () => ({ version: '0' }), connectNative: () => { throw new Error('немає'); },
      onMessage: { addListener: (fn) => L[window.__who].push(fn) },
      sendMessage: (m) => { if (m?.type === 'video') L.bg.forEach((fn) => fn(m, { id: 'ext', tab: { id: 1 } }, () => {})); return Promise.resolve(); } },
    tabs: { sendMessage: (id, m) => { L.ct.forEach((fn) => fn(m, { id: 'ext' })); return Promise.resolve(); }, onRemoved: { addListener() {} } },
    scripting: { executeScript: async () => [] },
  };`;
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'], executablePath: process.env.CHROME_PATH || (await chromium.executablePath()), headless: 'shell' });
const errors = [], ok = (t) => console.log('✓ ' + t);
const instance = async (name, query = '') => { // «розширення»: сторінка з відео + фонова служба + скрипт сторінки
  const p = await browser.newPage(); p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await p.goto(`${mediaOrigin}/blank.html${query}`);
  await p.addScriptTag({ content: STUB }); await p.addScriptTag({ content: bgSrc });
  await p.evaluate(() => { window.__who = 'ct'; });
  await p.addScriptTag({ content: ctSrc });
  await p.waitForFunction(() => document.querySelector('#v').readyState >= 1);
  return p;
};
const cmd = (p, m) => p.evaluate((x) => window.__popup(x), m);
try {
  const e1 = await instance('ext-host', '?session=secret#frag'), e2 = await instance('ext-guest');
  await cmd(e1, { type: 'create', server: base, name: 'Host' });
  await e1.waitForFunction(() => window.__popup({ type: 'status' }).then((v) => v.connected));
  const view = await cmd(e1, { type: 'status' });
  assert.equal(view.isHost, true); ok('розширення створило кімнату: ' + view.code);
  await cmd(e2, { type: 'join', server: base, name: 'Guest', invite: view.invite });
  await e2.waitForFunction(() => window.__popup({ type: 'status' }).then((v) => v.connected && !v.isHost));
  await cmd(e1, { type: 'attach', tabId: 1 }); await cmd(e2, { type: 'attach', tabId: 1 });
  assert.equal((await cmd(e1, { type: 'status' })).peers.length, 2); ok('гість приєднався, вкладки підключено');

  await e1.evaluate(() => document.querySelector('#v').play());
  await e2.waitForFunction(() => { const v = document.querySelector('#v'); return !v.paused && v.currentTime > 0.5; }); ok('Play синхронізовано');
  await e1.evaluate(() => { document.querySelector('#v').currentTime = 15; });
  await e2.waitForFunction(() => Math.abs(document.querySelector('#v').currentTime - 15) < 2.5); ok('Seek синхронізовано');
  await e1.evaluate(() => document.querySelector('#v').pause());
  await e2.waitForFunction(() => document.querySelector('#v').paused); ok('Pause синхронізовано');
  const guestView = await cmd(e2, { type: 'status' });
  assert.match(guestView.state.url, /blank\.html$/); assert.doesNotMatch(guestView.state.url, /secret|\?|#/); ok('адреса сторінки передається без параметрів');

  await cmd(e2, { type: 'chat', text: 'привіт з розширення' });
  await e1.waitForFunction(() => window.__popup({ type: 'status' }).then((v) => v.chat.some((c) => c.text.includes('привіт'))));
  ok('чат між розширеннями');
  await e2.evaluate(() => { document.querySelector('#v').currentTime = 3; }); // гість не хост: команда не має передатись
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(await e1.evaluate(() => document.querySelector('#v').currentTime > 10)); ok('глядач не керує відео хоста');
  assert.deepEqual(errors, []);
  console.log('\nE2E розширення: усе пройшло');
} catch (e) { console.error('\nE2E розширення ПРОВАЛЕНО:', e.message); process.exitCode = 1; }
finally { await browser.close(); media.close(); app.close(); setTimeout(() => process.exit(), 200); }

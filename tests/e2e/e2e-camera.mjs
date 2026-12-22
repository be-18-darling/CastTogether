// Трансляція камери (штучна камера Chromium) і список пристроїв.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { createServer } from '../../services/signaling-server/server.js';

process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs20.x';
const { default: chromium } = await import('@sparticuz/chromium');
const app = createServer(); app.listen(0, '127.0.0.1'); await once(app, 'listening');
const base = `http://127.0.0.1:${app.address().port}/`;
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  executablePath: process.env.CHROME_PATH || (await chromium.executablePath()), headless: 'shell',
});
const errors = [], ok = (t) => console.log('✓ ' + t);
const open = async (name) => { const p = await browser.newPage(); p.setDefaultTimeout(30000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(base); await p.type('#name', name); return p; };
const frames = (p) => p.$eval('#screen', (v) => v.getVideoPlaybackQuality().totalVideoFrames);
try {
  const host = await open('Host'), guest = await open('Guest');
  await host.click('#create'); await host.waitForSelector('#room:not([hidden])');
  await host.click('#cam'); await host.waitForFunction(() => document.querySelector('#cam').textContent.includes('Зупинити'));
  const cams = await host.$$eval('#camSel option', (o) => o.map((x) => x.value));
  assert.ok(cams.length >= 2, 'список камер порожній'); ok(`камера запущена, пристроїв у списку: ${cams.length - 1}`);
  await guest.$eval('#invite', (e, v) => { e.value = v; }, (await host.$eval('#link', (e) => e.textContent)).split('#')[1]);
  await guest.click('#join'); await guest.waitForSelector('#room:not([hidden])');
  await guest.waitForFunction(() => { const v = document.querySelector('#screen'); return !v.hidden && v.videoWidth > 0; });
  const a = await frames(guest); await sleep(1500); const b = await frames(guest);
  assert.ok(b > a + 5, `кадри камери не надходять: ${a} → ${b}`); ok('гість бачить відео з камери');
  await host.click('#cam');
  await host.waitForFunction(() => document.querySelector('#cam').textContent === 'Камера' && document.querySelector('#share').textContent.includes('Транслювати'));
  await guest.waitForFunction(() => document.querySelector('#screen').hidden); ok('зупинка камери знімає відео в гостя');
  assert.deepEqual(errors, []); console.log('\nE2E камера: усе пройшло');
} catch (e) { console.error('\nE2E камера ПРОВАЛЕНО:', e.message); process.exitCode = 1; }
finally { await browser.close(); app.close(); setTimeout(() => process.exit(), 200); }

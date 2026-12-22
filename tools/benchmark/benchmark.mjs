// Вимір кодування WebRTC у браузері: тестова картинка заданої роздільності й частоти кадрів іде через пару з’єднань усередині сторінки.
// Показує, чи справді браузер на цьому ПК тримає режим, і який кодувальник (програмний чи апаратний) він використав.
// Запуск: node tools/benchmark/benchmark.mjs [--codec=vp9|h264|av1|vp8] [--seconds=8] [--cases=1080p60,2160p30] ; CHROME_PATH=шлях до chrome.exe ; HEADLESS=0 для вікна.
import { writeFileSync } from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import puppeteer from 'puppeteer-core';
import { LEVELS } from '../../packages/quality-engine/index.js';

const arg = (name, def) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? def;
const codec = arg('codec', ''), seconds = Number(arg('seconds', 8));
const ALL = ['720p30', '1080p30', '1080p60', '1440p60', '2160p30', '2160p60'];
const cases = arg('cases', ALL.join(',')).split(',').map((c) => {
  const [, h, fps] = /^(\d+)p(\d+)$/.exec(c) ?? [];
  const level = LEVELS.find((l) => l.h === +h && l.fps === +fps);
  if (!level) throw new Error(`невідомий режим ${c}; доступні: ${ALL.join(', ')}`);
  return { name: c, h: +h, w: Math.round((+h * 16) / 9), fps: +fps, kbps: level.kbps };
});

let executablePath = process.env.CHROME_PATH, args = ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];
if (!executablePath) { // у середовищі без Chrome беремо вбудований Chromium (лише Linux, програмне кодування)
  process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs20.x';
  const { default: chromium } = await import('@sparticuz/chromium');
  executablePath = await chromium.executablePath(); args = [...chromium.args, '--no-sandbox', ...args];
}
const site = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }).end('<!doctype html><title>benchmark</title>'));
site.listen(0, '127.0.0.1'); await once(site, 'listening');
const pageUrl = `http://127.0.0.1:${site.address().port}/`;
const browser = await puppeteer.launch({ executablePath, args, headless: process.env.HEADLESS === '0' ? false : 'shell' });
const version = await browser.version(); // після закриття останньої вкладки браузер завершується

// Виконується в сторінці
async function runCase({ w, h, fps, kbps, codec, seconds }) {
  const guard = await navigator.mediaDevices.getUserMedia({ video: true }).catch(() => null); // відкриває деталі кодувальника в статистиці
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d'); let n = 0;
  // Три заздалегідь підготовлені «насичені» кадри (градієнт із шумом): малювання під час вимірювання зводиться до копіювання,
  // тож джерело не гальмує кодувальник. Кожен наступний кадр суттєво відрізняється від попереднього.
  const frames = [0, 1, 2].map((k) => {
    const c = new OffscreenCanvas(w, h), cx = c.getContext('2d'), img = cx.createImageData(w, h), d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, noise = (Math.random() * 48) | 0;
      d[i] = ((x * 255) / w + k * 85 + noise) & 255; d[i + 1] = ((y * 255) / h + k * 40 + noise) & 255; d[i + 2] = (((x + y) * 127) / (w + h) + k * 120 + noise) & 255; d[i + 3] = 255;
    }
    cx.putImageData(img, 0, 0);
    return c;
  });
  const draw = () => { ctx.drawImage(frames[n % 3], 0, 0); n++; };
  draw(); const timer = setInterval(draw, 1000 / fps);
  const pc1 = new RTCPeerConnection(), pc2 = new RTCPeerConnection();
  const done = () => { guard?.getTracks().forEach((t) => t.stop()); clearInterval(timer); pc1.close(); pc2.close(); };
  pc1.onicecandidate = (e) => e.candidate && pc2.addIceCandidate(e.candidate);
  pc2.onicecandidate = (e) => e.candidate && pc1.addIceCandidate(e.candidate);
  const stream = canvas.captureStream(fps);
  const sender = pc1.addTrack(stream.getVideoTracks()[0], stream);
  if (codec) {
    const caps = RTCRtpSender.getCapabilities('video').codecs, want = caps.filter((c) => c.mimeType.toLowerCase() === 'video/' + codec);
    if (!want.length) { done(); return { error: `кодек ${codec} браузер не підтримує` }; }
    pc1.getTransceivers()[0].setCodecPreferences([...want, ...caps.filter((c) => !want.includes(c))]);
  }
  await pc1.setLocalDescription(); await pc2.setRemoteDescription(pc1.localDescription);
  await pc2.setLocalDescription(); await pc1.setRemoteDescription(pc2.localDescription);
  const p = sender.getParameters(); if (!p.encodings?.length) p.encodings = [{}];
  Object.assign(p.encodings[0], { maxBitrate: kbps * 1000, maxFramerate: fps }); p.degradationPreference = 'maintain-resolution';
  try { await sender.setParameters(p); } catch { /* не всі браузери приймають degradationPreference */ }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 100 && pc1.connectionState !== 'connected'; i++) await sleep(100);
  if (pc1.connectionState !== 'connected') { done(); return { error: 'з’єднання не встановилось' }; }
  await sleep(3000); // розгін
  const samples = []; let prev;
  for (let i = 0; i < seconds; i++) {
    await sleep(1000);
    const s1 = [...(await pc1.getStats()).values()], s2 = [...(await pc2.getStats()).values()];
    const o = s1.find((x) => x.type === 'outbound-rtp' && x.kind === 'video'), src = s1.find((x) => x.type === 'media-source'), r = s2.find((x) => x.type === 'inbound-rtp' && x.kind === 'video');
    if (!o) continue;
    samples.push({ enc: o.framesPerSecond ?? 0, src: src?.framesPerSecond ?? 0, rx: r?.framesPerSecond ?? 0, kbps: prev ? ((o.bytesSent - prev.b) * 8) / (o.timestamp - prev.t) : 0,
      w: o.frameWidth, h: o.frameHeight, lim: o.qualityLimitationReason, encImpl: o.encoderImplementation, decImpl: r?.decoderImplementation });
    prev = { b: o.bytesSent, t: o.timestamp };
  }
  done();
  const avg = (k) => samples.reduce((a, s) => a + (s[k] || 0), 0) / Math.max(1, samples.length), last = samples.at(-1) ?? {};
  const limits = [...new Set(samples.map((s) => s.lim))].join('+');
  return { enc: avg('enc'), src: avg('src'), rx: avg('rx'), kbps: avg('kbps'), w: last.w, h: last.h, lim: limits, encImpl: last.encImpl, decImpl: last.decImpl };
}

const software = /libvpx|libaom|openh264|software|dav1d/i, hardware = /external|mediafoundation|videotoolbox|nvenc|nvidia|vaapi|amf|quick ?sync|hardware/i;
const kind = (impl) => (!impl ? '?' : hardware.test(impl) ? 'апаратний' : software.test(impl) ? 'програмний' : 'невідомо');
const why = (c, r) => r.error ? r.error
  : r.src < 0.9 * c.fps ? 'джерело (тестова картинка) не встигає: упирається ПК/браузер ще до кодувальника'
  : r.h !== c.h ? `роздільність знижено до ${r.h}p`
  : r.enc < 0.9 * c.fps ? (r.lim.includes('cpu') ? 'кодувальник не встигає (навантаження CPU)' : r.lim.includes('bandwidth') ? 'обмеження біт-рейту' : 'кодувальник віддає менше кадрів')
  : /none/.test(r.lim) ? '' : `браузер обмежує якість: ${r.lim}`;
const results = [];
try {
  for (const c of cases) {
    const page = await browser.newPage(); await page.goto(pageUrl);
    const r = await page.evaluate(runCase, { ...c, codec, seconds }).catch((e) => ({ error: e.message }));
    if (!browser.connected) { // браузер впав, найчастіше через брак пам’яті на кадрах 4K
      console.log(`${c.name}: браузер аварійно завершився (ймовірно, не вистачило пам’яті); решту режимів пропущено`);
      results.push({ режим: c.name, error: 'браузер аварійно завершився', досягнуто: false }); break;
    }
    await page.close();
    const ok = !r.error && r.h === c.h && r.enc >= 0.9 * c.fps && /^none$/.test(r.lim);
    const reason = ok ? '' : why(c, r);
    results.push({ режим: c.name, ...r, досягнуто: ok, кодувальник: kind(r.encImpl), причина: reason });
    console.log(r.error ? `${c.name}: ПОМИЛКА ${r.error}` :
      `${c.name.padEnd(8)} джерело ${r.src.toFixed(0).padStart(3)} к/с | кодовано ${r.enc.toFixed(0).padStart(3)} к/с ${r.w}×${r.h} | ${r.kbps.toFixed(0).padStart(6)} кбіт/с | обмеження: ${r.lim.padEnd(9)} | прийом ${r.rx.toFixed(0).padStart(3)} к/с | ${r.encImpl} (${kind(r.encImpl)}) | ${ok ? 'ДОСЯГНУТО' : 'НЕ досягнуто: ' + reason}`);
  }
  const out = { дата: new Date().toISOString(), браузер: version, кодек: codec || 'за замовчуванням', секунд: seconds, результати: results };
  writeFileSync('benchmark-result.json', JSON.stringify(out, null, 2)); console.log('\nРезультати записано у benchmark-result.json');
} finally { await browser.close().catch(() => {}); site.close(); }

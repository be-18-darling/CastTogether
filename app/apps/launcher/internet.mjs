// Точка входу для файлу «Запустити TogetherCast.cmd».
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CLOUDFLARED, download } from './download.js';
import { start } from './launcher.js';
import { startRelay } from '../../services/relay/auto.js';

// У портативній папці cloudflared лежить у runtime/ (на Windows завантажується першого разу); інакше шукаємо в системі.
const bundled = fileURLToPath(new URL(`../../../runtime/cloudflared${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
let command = process.env.CLOUDFLARED || (existsSync(bundled) ? bundled : 'cloudflared');

function openBrowser(address) {
  if (process.env.NO_BROWSER) return;
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', address]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [address]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

console.log('TogetherCast запускається...\n');
if (!process.env.CLOUDFLARED && process.platform === 'win32' && !existsSync(bundled)) {
  console.log('Перший запуск: завантажую cloudflared від Cloudflare (близько 55 МБ, один раз)...');
  let shown = 0;
  try {
    await download(bundled, CLOUDFLARED, (p) => { if (p >= shown + 10) console.log(`  ${(shown = p - (p % 10))}%`); });
    command = bundled;
  } catch (e) {
    console.log(`Не вдалося завантажити cloudflared: ${e.cause?.message || e.message}\n`);
  }
}
console.log('Відкриваю доступ з інтернету (зазвичай це кілька секунд, інколи до хвилини)...\n');
console.log('Перевіряю мережу для TURN-ретранслятора...');
const relay = await startRelay().catch((e) => ({ reason: e.message }));
console.log(relay.url ? 'TURN увімкнено.\n' : `TURN вимкнено: ${relay.reason}. Решта програми працює.\n`);
try {
  const app = await start({
    relay: relay.url ? relay : undefined,
    port: Number(process.env.PORT) || 8787,
    command,
    onLost: () => console.log('\nЗв’язок з інтернетом розірвано. Закрийте це вікно й запустіть файл ще раз.'),
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => { app.stop(); Promise.resolve(relay.stop?.()).finally(() => process.exit(0)); });
  if (app.url) {
    console.log(`ГОТОВО. Друзі зможуть зайти з будь-якого інтернету.

  1. У браузері введіть ім’я й натисніть «Створити кімнату».
  2. Натисніть «Копіювати запрошення» й надішліть його друзям.

  Це вікно не закривайте, поки дивитеся: інакше друзі відключаться.

  Ваша сторінка:     ${app.local}
  Адреса для друзів: ${app.url}
  (після кожного запуску адреса нова)`);
  } else {
    console.log(`НЕ ВДАЛОСЯ відкрити доступ з інтернету.
Програма працює лише на цьому комп’ютері: ${app.local}
Перевірте інтернет (антивірус або брандмауер могли заблокувати cloudflared), закрийте це вікно й запустіть файл ще раз.

Технічні подробиці:
${app.log.trim().split('\n').slice(-5).join('\n')}`);
  }
  openBrowser(app.local);
} catch (e) {
  console.log(`Не вдалося запустити TogetherCast: ${e.message}`);
  process.exitCode = 1;
}

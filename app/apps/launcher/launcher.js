// Запуск «одним кліком»: локальний сервер і тимчасовий тунель Cloudflare, щоб друзі могли зайти з інтернету.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from '../../services/signaling-server/server.js';

// Адреса швидкого тунелю складається зі слів через дефіс (api.trycloudflare.com з повідомлень про помилки не підходить).
const TUNNEL_URL = /https:\/\/[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com/;

async function listen(server, port) {
  for (const p of [port, port && port + 1, port && port + 2, 0]) {
    try {
      server.listen(p, '127.0.0.1');
      await once(server, 'listening');
      return server.address().port;
    } catch (e) { if (e.code !== 'EADDRINUSE') throw e; }
  }
  throw new Error('немає вільного порту');
}

// Чекає, доки тунель і отримає адресу, і справді під’єднається. Інакше url = null.
function openTunnel(command, args, port, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(command, [...args, 'tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let url = null, log = '', done = false;
    const finish = (value) => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (!value) child.kill();
      resolve({ child, url: value, log });
    };
    const read = (chunk) => {
      if (done) return;
      log = (log + chunk).slice(-6000);
      url ??= log.match(TUNNEL_URL)?.[0] ?? null;
      if (url && log.includes('Registered tunnel connection')) finish(url);
    };
    child.stdout.on('data', read); child.stderr.on('data', read);
    child.on('error', (e) => { log += e.message; finish(null); });
    child.on('exit', () => finish(null));
    const timer = setTimeout(() => finish(null), timeoutMs);
  });
}

export async function start({ port = 8787, command = 'cloudflared', args = [], timeoutMs = 45000, onLost = () => {}, ...options } = {}) {
  let url = null, stopped = false;
  const server = createServer({ ...options, plans: false, publicUrl: () => url, localCreateOnly: true });
  const actual = await listen(server, port);
  const tunnel = await openTunnel(command, args, actual, timeoutMs);
  url = tunnel.url;
  const lost = () => { if (stopped || !url) return; url = null; onLost(); };
  if (url) {
    tunnel.child.on('exit', lost);
    if (tunnel.child.exitCode !== null) lost();
  }
  const stop = () => { stopped = true; tunnel.child.kill(); server.close(); server.closeAllConnections(); };
  return { server, port: actual, local: `http://localhost:${actual}`, url: tunnel.url, log: tunnel.log, child: tunnel.child, stop };
}

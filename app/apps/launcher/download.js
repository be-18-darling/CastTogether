// Одноразове завантаження допоміжної програми: файл з'являється лише після перевірки SHA-256.
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// Офіційна збірка Cloudflare; сума збігається з тією, що вказана на сторінці випуску 2026.12.2.
export const CLOUDFLARED = {
  url: 'https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-windows-amd64.exe',
  sha256: '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264',
};

export async function download(target, { url, sha256 }, onProgress = () => {}) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`сервер відповів ${res.status}`);
  const total = Number(res.headers.get('content-length')), hash = createHash('sha256'), part = `${target}.part`;
  let got = 0;
  const check = new Transform({ transform(chunk, _, done) { hash.update(chunk); got += chunk.length; if (total) onProgress(Math.floor((got / total) * 100)); done(null, chunk); } });
  try {
    await mkdir(dirname(target), { recursive: true });
    await pipeline(res.body, check, createWriteStream(part));
    if (hash.digest('hex') !== sha256) throw new Error('файл не пройшов перевірку справжності');
    await rename(part, target);
  } finally { await rm(part, { force: true }); }
}

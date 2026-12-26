import { scrypt, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { promisify } from 'node:util';
const kdf = promisify(scrypt);

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await kdf(pw, salt, 64)).toString('hex')}`;
}
export async function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  const a = await kdf(pw, Buffer.from(salt, 'hex'), 64), b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
// Порівняння секретів за постійний час. Довжину рахуємо в байтах: інакше timingSafeEqual кидає виняток на не-ASCII тексті.
export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
const mac = (body, secret) => createHmac('sha256', secret).update(body).digest();
export function signToken(claims, secret, ttlSec = 3600, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ ...claims, exp: Math.floor(now / 1000) + ttlSec })).toString('base64url');
  return `${body}.${mac(body, secret).toString('base64url')}`;
}
export function verifyToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 1000) return null;
  const [body, sig, ...rest] = token.split('.');
  if (!body || !sig || rest.length) return null;
  const want = mac(body, secret), got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try { const c = JSON.parse(Buffer.from(body, 'base64url')); return c.exp * 1000 > now ? c : null; } catch { return null; }
}

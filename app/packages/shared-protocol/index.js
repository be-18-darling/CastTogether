const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const num = (v) => Number.isFinite(v) && v >= 0;
const url = (v) => v === '' || (str(v, 2000) && /^https?:\/\//i.test(v));
const rules = {
  ping: () => true,
  grant: (m) => str(m.to, 16) && typeof m.allow === 'boolean',
  kick: (m) => str(m.to, 16),
  queue_add: (m) => str(m.url, 2000) && url(m.url),
  queue_remove: (m) => Number.isInteger(m.index) && m.index >= 0 && m.index < 50,
  queue_next: () => true,
  create: (m) => str(m.name, 32) && (m.auth === undefined || str(m.auth, 1000)),
  join: (m) => str(m.name, 32) && str(m.code, 12) && str(m.token, 64),
  chat: (m) => str(m.text, 1000),
  sync: (m) => url(m.url) && typeof m.playing === 'boolean' && num(m.time) && num(m.rate) && m.rate >= 0.25 && m.rate <= 4,
  signal: (m) => str(m.to, 16) && m.data !== null && typeof m.data === 'object',
};
export function parse(raw) {
  try {
    const m = JSON.parse(raw);
    return Object.hasOwn(rules, m?.type) && rules[m.type](m) ? m : null;
  } catch { return null; }
}

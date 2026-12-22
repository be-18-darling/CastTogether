const S = { ws: null, ping: null, me: null, host: null, peers: [], code: null, invite: null, tab: null, chat: [], state: null, err: '', np: null, native: '' };
const ERR = { bad_invite: 'Запрошення недійсне.', room_full: 'Кімната заповнена.', host_only: 'Лише хост керує відео.' };
const isHost = () => S.me !== null && S.me === S.host;
const view = () => ({ connected: S.ws?.readyState === 1 && S.me !== null, code: S.code, invite: S.invite, isHost: isHost(), peers: S.peers, host: S.host, chat: S.chat, tab: S.tab, state: S.state, err: S.err, native: S.native });
const bcast = () => chrome.runtime.sendMessage({ type: 'status', status: view() }).catch(() => {});
function reset() { clearInterval(S.ping); Object.assign(S, { ws: null, me: null, host: null, peers: [], code: null, invite: null, chat: [], state: null }); }
function applyToTab() { if (S.tab !== null && S.state && !isHost()) chrome.tabs.sendMessage(S.tab, { type: 'apply', state: S.state }).catch(() => {}); }

function open(first, server, name) {
  let u;
  try { u = new URL(server); } catch { S.err = 'Некоректна адреса сервера.'; return; }
  if (!/^https?:$/.test(u.protocol) || !name) { S.err = 'Вкажіть адресу http(s) та ім’я.'; return; }
  S.ws?.close(); reset(); S.err = '';
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'; u.pathname = '/ws'; u.search = ''; u.hash = '';
  const ws = new WebSocket(u.href);
  S.ws = ws;
  ws.onopen = () => { ws.send(JSON.stringify({ ...first, name })); S.ping = setInterval(() => ws.readyState === 1 && ws.send('{"type":"ping"}'), 20000); };
  ws.onmessage = (e) => { try { onMsg(JSON.parse(e.data)); } catch { /* ігноруємо некоректні дані */ } bcast(); };
  ws.onclose = () => { if (S.ws !== ws) return; if (S.me === null && !S.err) S.err = 'Не вдалося підключитися.'; reset(); bcast(); };
}
function onMsg(m) {
  if (m.type === 'joined') { S.me = m.id; S.code = m.code; S.invite = `${m.code}.${m.token}`; if (m.state) S.state = m.state; applyToTab(); }
  else if (m.type === 'roster') { S.host = m.host; S.peers = m.peers; }
  else if (m.type === 'chat') S.chat = [...S.chat, { from: String(m.from), text: String(m.text) }].slice(-50);
  else if (m.type === 'sync') { S.state = m; applyToTab(); }
  else if (m.type === 'error') S.err = ERR[m.error] || 'Помилка: ' + m.error;
}
function native() {
  if (S.np) return S.np;
  const p = chrome.runtime.connectNative('com.togethercast.host');
  p.onMessage.addListener((m) => { S.native = m?.v === 1 && m.type === 'hello_ok' ? `Зв’язок є: ${m.app} ${m.version}` : 'Відповідь хоста: ' + (m?.error || m?.type); bcast(); });
  p.onDisconnect.addListener(() => { S.np = null; S.native = 'Немає зв’язку: ' + (chrome.runtime.lastError?.message || 'відключено'); bcast(); });
  return (S.np = p);
}
async function handle(m) {
  switch (m?.type) {
    case 'create': open({ type: 'create' }, m.server, m.name); break;
    case 'join': {
      const [code, token] = String(m.invite).split('#').pop().trim().split('.');
      if (code && token) open({ type: 'join', code, token }, m.server, m.name); else S.err = 'Вставте запрошення повністю.';
      break;
    }
    case 'leave': S.ws?.close(); reset(); S.err = ''; break;
    case 'attach':
      if (Number.isInteger(m.tabId)) {
        await chrome.scripting.executeScript({ target: { tabId: m.tabId }, files: ['content.js'] })
          .then(() => { S.tab = m.tabId; applyToTab(); }, () => { S.err = 'Не вдалося підключитися до вкладки.'; });
      }
      break;
    case 'chat':
      if (S.ws?.readyState === 1 && typeof m.text === 'string' && m.text.trim()) S.ws.send(JSON.stringify({ type: 'chat', text: m.text.slice(0, 1000) }));
      break;
    case 'native': native().postMessage({ v: 1, id: crypto.randomUUID(), type: 'hello', ext: chrome.runtime.getManifest().version }); break;
  }
  bcast();
  return view();
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (sender.tab) { // повідомлення від скрипта сторінки: лише події відео активної вкладки
    if (m?.type === 'video' && sender.tab.id === S.tab && isHost() && S.ws?.readyState === 1 && /^https?:\/\//.test(m.url) && Number.isFinite(m.time) && Number.isFinite(m.rate)) {
      S.ws.send(JSON.stringify({ type: 'sync', url: m.url, playing: m.playing === true, time: Math.max(0, m.time), rate: m.rate }));
    }
    return;
  }
  handle(m).then(reply);
  return true;
});
chrome.tabs.onRemoved.addListener((id) => { if (id === S.tab) { S.tab = null; bcast(); } });

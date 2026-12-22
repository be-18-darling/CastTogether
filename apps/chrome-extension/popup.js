const $ = (id) => document.getElementById(id);
const ask = (m) => chrome.runtime.sendMessage(m);
const saved = JSON.parse(localStorage.getItem('tc') || '{}');
$('server').value = saved.server || 'http://localhost:8787';
$('name').value = saved.name || '';
const form = () => { localStorage.setItem('tc', JSON.stringify({ server: $('server').value, name: $('name').value })); return { server: $('server').value.trim(), name: $('name').value.trim() }; };
function render(s) {
  $('err').textContent = s.err || ''; $('natst').textContent = s.native || '';
  $('off').hidden = s.connected; $('on').hidden = !s.connected;
  if (!s.connected) return;
  $('info').textContent = `Кімната ${s.code} · ${s.isHost ? 'ви хост' : 'ви глядач'} · ${s.peers.map((p) => p.name).join(', ')}`;
  $('inv').value = s.invite;
  $('now').textContent = s.tab === null ? 'Вкладку ще не підключено.' : 'Вкладку підключено.';
  $('open').dataset.url = s.state?.url || ''; $('open').hidden = s.isHost || !/^https?:\/\//.test(s.state?.url || '');
  $('log').replaceChildren(...s.chat.map((c) => { const d = document.createElement('div'); d.textContent = `${c.from}: ${c.text}`; return d; }));
  $('log').scrollTop = 1e9;
}
$('create').onclick = () => ask({ type: 'create', ...form() }).then(render);
$('join').onclick = () => ask({ type: 'join', ...form(), invite: $('invite').value }).then(render);
$('leave').onclick = () => ask({ type: 'leave' }).then(render);
$('nat').onclick = () => ask({ type: 'native' });
$('attach').onclick = async () => { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); ask({ type: 'attach', tabId: t.id }).then(render); };
$('open').onclick = () => chrome.tabs.create({ url: $('open').dataset.url });
$('chat').onsubmit = (e) => { e.preventDefault(); ask({ type: 'chat', text: $('text').value }); $('text').value = ''; };
chrome.runtime.onMessage.addListener((m) => { if (m?.type === 'status') render(m.status); });
ask({ type: 'status' }).then(render);

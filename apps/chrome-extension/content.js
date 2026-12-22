(() => {
  if (window.__tcSync) return;
  window.__tcSync = true;
  let mute = 0; // час, до якого ігноруємо події, викликані віддаленою командою
  const pick = () => [...document.querySelectorAll('video')]
    .filter((v) => v.readyState > 0 || v.currentSrc)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  const send = (v) => chrome.runtime.sendMessage({
    type: 'video', url: location.origin + location.pathname, // без параметрів запиту та фрагмента
    playing: !v.paused, time: v.currentTime, rate: v.playbackRate,
  }).catch(() => {});
  for (const n of ['play', 'pause', 'seeked', 'ratechange']) {
    document.addEventListener(n, (e) => { if (e.target instanceof HTMLVideoElement && Date.now() > mute) send(e.target); }, true);
  }
  setInterval(() => { const v = pick(); if (v && !v.paused) send(v); }, 3000);
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (sender.id !== chrome.runtime.id || m?.type !== 'apply') return;
    const v = pick(), s = m.state;
    if (!v || !s || !Number.isFinite(s.time) || !Number.isFinite(s.rate)) return;
    mute = Date.now() + 800;
    v.playbackRate = s.rate;
    if (Math.abs(v.currentTime - s.time) > 0.7) v.currentTime = s.time;
    if (s.playing) v.play().catch(() => {}); else v.pause();
  });
})();

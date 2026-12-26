// Рівні якості: від найнижчого до найвищого. Це цілі кодувальника, а не гарантія для обладнання.
export const LEVELS = [
  { h: 480, fps: 30, kbps: 1000 }, { h: 720, fps: 30, kbps: 2500 },
  { h: 1080, fps: 30, kbps: 5000 }, { h: 1080, fps: 60, kbps: 8000 },
  { h: 1440, fps: 60, kbps: 14000 }, { h: 2160, fps: 30, kbps: 16000 },
  { h: 2160, fps: 60, kbps: 30000 },
];
// Найвищий рівень, що не перевищує реальну висоту джерела.
export function allowedMax(sourceH) {
  let max = 0;
  LEVELS.forEach((l, i) => { if (l.h <= Math.max(sourceH, LEVELS[0].h)) max = i; });
  return max;
}
// Гістерезис: вниз після 2 поганих замірів поспіль, вгору лише після 6 хороших.
export function createQuality({ start = 1 } = {}) {
  let level = start, bad = 0, good = 0;
  return {
    update({ loss, rtt }, max = LEVELS.length - 1) {
      if (loss > 0.05 || rtt > 400) { bad++; good = 0; }
      else if (loss < 0.01 && rtt < 150) { good++; bad = 0; }
      else { bad = 0; good = 0; }
      if (bad >= 2 && level > 0) { level--; bad = 0; }
      else if (good >= 6 && level < max) { level++; good = 0; }
      return (level = Math.min(level, max));
    },
  };
}
// Найвищий рівень, дозволений тарифом.
export function capLevel(maxH, maxFps) {
  let max = 0;
  LEVELS.forEach((l, i) => { if (l.h <= maxH && l.fps <= maxFps) max = i; });
  return max;
}

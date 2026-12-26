// Ліміти тарифів. Ціни навмисно окремо: логіка від них не залежить.
export const PLANS = {
  free: { maxPeers: 5, maxHeight: 720, maxFps: 30, voice: false },
  plus: { maxPeers: 15, maxHeight: 1080, maxFps: 30, voice: true },
  pro: { maxPeers: 30, maxHeight: 2160, maxFps: 60, voice: true },
};
// Коли тарифи вимкнені (типовий режим), кожна кімната отримує все.
export const OPEN = { maxPeers: 30, maxHeight: 2160, maxFps: 60, voice: true };
export const PRICES_USD_MONTH = { free: 0, plus: 4.99, pro: 9.99 };
export const tierOf = (name) => (Object.hasOwn(PLANS, name) ? name : 'free');

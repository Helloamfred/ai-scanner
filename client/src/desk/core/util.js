/* Small helpers shared by the whole app */
export const last = a => a[a.length - 1];
export const sign = x => (x > 0 ? 1 : x < 0 ? -1 : 0);
export const r2 = x => Math.round(x * 100) / 100;

export function fmt(x, d) {
  if (x == null || !isFinite(x)) return "–";
  if (d != null) return (+x).toFixed(d);
  const a = Math.abs(x);
  return (+x).toFixed(a >= 1000 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : 5);
}
export function money(x, cur) {
  return isFinite(x)
    ? (+x).toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + (cur ? " " + cur : "")
    : "–";
}
export const pct = (x, d = 2) => (isFinite(x) ? (x > 0 ? "+" : "") + x.toFixed(d) + "%" : "–");
export function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.floor(m / 60) + " h ago" : Math.floor(m / 1440) + " d ago";
}
export const hm = ms => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const dur = ms => {
  const m = Math.max(0, Math.round(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};
export async function pool(items, n, fn) {
  const q = [...items];
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(n, q.length)) }, async () => {
      while (q.length) {
        const it = q.shift();
        try { await fn(it); } catch (e) { /* keep going */ }
      }
    })
  );
}
let actx = null;
export function beep(f = 880) {
  try {
    actx = actx || new AudioContext();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = f; g.gain.value = 0.12;
    o.connect(g); g.connect(actx.destination);
    o.start(); o.stop(actx.currentTime + 0.22);
  } catch (e) { /* no audio */ }
}
export const isGold = sym => /XAU/.test(sym || "");

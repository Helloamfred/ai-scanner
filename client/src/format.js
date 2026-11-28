export const fmtKes = (n) => `KES ${Number(n).toLocaleString('en-KE', { maximumFractionDigits: 0 })}`;
export const fmtUsd = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** Main display price for a plan: KES when M-Pesa pricing is set, otherwise USD. */
export function planPrice(p) {
  if (!p) return null;
  if (p.kes) return { main: fmtKes(p.kes), alt: p.usd ? `${fmtUsd(p.usd)} in crypto` : null };
  if (p.usd) return { main: fmtUsd(p.usd), alt: null };
  return null;
}

/** What the yearly plan saves compared with paying quarterly for a year, if anything. */
export function yearlySavings(plans) {
  const q = plans?.quarterly;
  const y = plans?.yearly;
  if (q?.kes && y?.kes && q.kes * 4 > y.kes) return fmtKes(q.kes * 4 - y.kes);
  if (q?.usd && y?.usd && q.usd * 4 > y.usd) return fmtUsd(q.usd * 4 - y.usd);
  return null;
}

export const PLAN_INFO = {
  quarterly: { name: 'Quarterly', length: '3 months', per: 'every 3 months' },
  yearly: { name: 'Yearly', length: '12 months', per: 'per year' },
};

/** Phone icon for phones/tablets, monitor for everything else. */
export const deviceIcon = (label = '') => (/iPhone|iPad|Android/.test(label) ? 'phone' : 'device');

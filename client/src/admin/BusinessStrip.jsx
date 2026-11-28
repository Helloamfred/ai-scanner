import { useEffect, useState } from 'react';
import { api } from '../api.js';

const money = (n, cur) => `${cur === 'KES' ? 'KES ' : cur === 'USD' ? '$' : ''}${Math.round(n).toLocaleString()}${cur && !['KES', 'USD'].includes(cur) ? ' ' + cur : ''}`;

/* Subscribers, revenue and reviews at a glance, on the admin home screen. */
export default function BusinessStrip({ go }) {
  const [o, setO] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const load = () => api('/admin/overview').then((d) => alive && setO(d)).catch((e) => alive && setError(e.message));
    load();
    const t = setInterval(load, 60000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (error) return <p className="dk-err">Couldn't load the business numbers: {error}</p>;
  if (!o) return <div className="adm-strip is-loading" aria-hidden="true">{[0, 1, 2, 3].map((i) => <div key={i} className="adm-kpi" />)}</div>;
  const rev = o.revenue30.reduce((m, r) => ({ ...m, [r.currency]: (m[r.currency] || 0) + r.amount }), {});
  const revText = Object.keys(rev).length ? Object.entries(rev).map(([c, a]) => money(a, c)).join(' + ') : 'None yet';
  return (
    <div className="adm-strip">
      <button type="button" className="adm-kpi" onClick={() => go('users', 'active')}>
        <span>Active subscribers</span>
        <b>{o.subscribers.active}</b>
        <small>{o.subscribers.yearly} yearly, {o.subscribers.quarterly} quarterly{o.subscribers.ending_soon ? `, ${o.subscribers.ending_soon} ending this week` : ''}</small>
      </button>
      <div className="adm-kpi">
        <span>M-Pesa and crypto, 30 days</span>
        <b className="adm-kpi-text">{revText}</b>
        <small>{o.revenue30.reduce((n, r) => n + r.payments, 0)} payments. Card income is in Stripe.</small>
      </div>
      <button type="button" className="adm-kpi" onClick={() => go('users', 'all')}>
        <span>New sign-ups</span>
        <b>{o.users.new7}</b>
        <small>this week, {o.users.new30} in 30 days</small>
      </button>
      <button type="button" className={`adm-kpi ${o.reviewsPending ? 'is-attn' : ''}`} onClick={() => go('reviews')}>
        <span>Reviews waiting</span>
        <b>{o.reviewsPending}</b>
        <small>{o.channels.telegram} on Telegram, {o.channels.discord} on Discord, {o.trading.accountsOn} auto-trading</small>
      </button>
    </div>
  );
}

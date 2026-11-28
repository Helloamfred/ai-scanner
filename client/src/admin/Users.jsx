import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Btn, Card, Empty, Icon, Pill, Seg, Sheet, SureBtn } from '../desk/ui/kit.jsx';
import { toast } from '../desk/core/store.js';

const FILTERS = [['all', 'All'], ['active', 'Active'], ['expired', 'Expired'], ['unpaid', 'Not paid'], ['admins', 'Admins']];
const PROVIDER = { stripe: 'Card', mpesa: 'M-Pesa', crypto: 'Crypto', mock: 'Test', admin: 'Added by admin' };
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const daysLeft = (d) => Math.ceil((new Date(d).getTime() - Date.now()) / 86400000);

function PlanPill({ u }) {
  if (u.role === 'admin') return <Pill tone="warn">Admin</Pill>;
  const s = u.subscription;
  if (s.active) {
    const left = daysLeft(s.currentPeriodEnd);
    return <Pill tone={left <= 7 ? 'warn' : 'buy'}>{s.plan === 'yearly' ? 'Yearly' : 'Quarterly'} · {left}d</Pill>;
  }
  return <Pill>{s.status === 'none' ? 'Not paid' : 'Expired'}</Pill>;
}

function Detail({ id, onClose, onChanged }) {
  const { access } = useAuth();
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState('');
  const [days, setDays] = useState(30);
  const [error, setError] = useState('');
  const load = useCallback(() => api(`/admin/users/${id}`).then(setD).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  async function act(path, body, done) {
    setBusy(path);
    setError('');
    try {
      const r = await api(`/admin/users/${id}/${path}`, { method: 'POST', body });
      if (r.user) setD((x) => ({ ...x, user: r.user }));
      onChanged?.();
      toast(done, 'buy');
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  const u = d?.user;
  const self = u && u.id === access.user.id;
  return (
    <Sheet open onClose={onClose} title={u ? u.email : 'Subscriber'}>
      {!d ? (error ? <p className="dk-err">{error}</p> : <p className="muted">Loading…</p>) : (
        <>
          <div className="adm-detail-head">
            <PlanPill u={u} />
            {!u.verified && <Pill tone="sell">Email not verified</Pill>}
            {d.codeSharing?.length > 0 && <Pill tone="sell">Codes shared {d.codeSharing.length}×</Pill>}
            <span className="muted dk-small">Joined {day(u.createdAt)}, last seen {when(u.lastSeenAt)}</span>
          </div>
          <div className="adm-kv">
            <div><span>Plan</span><b>{u.subscription.plan ? `${u.subscription.plan === 'yearly' ? 'Yearly' : 'Quarterly'} (${PROVIDER[u.subscription.provider] || u.subscription.provider})` : 'None'}</b></div>
            <div><span>{u.subscription.active ? 'Active until' : 'Ended'}</span><b>{day(u.subscription.currentPeriodEnd)}</b></div>
            <div><span>Device</span><b>{u.device || 'Not activated'}</b></div>
            <div><span>Channels</span><b>{[u.channels.telegram && 'Telegram', u.channels.discord && 'Discord'].filter(Boolean).join(', ') || 'None'}</b></div>
            <div><span>Auto-trading</span><b>{d.tradingAccounts.length ? d.tradingAccounts.map((a) => `${a.label}${a.enabled ? ' (on)' : ''}`).join(', ') : 'No accounts'}</b></div>
          </div>
          {d.codeSharing?.length > 0 && (
            <div className="dk-banner is-danger">
              <b>Other accounts pasted this subscriber's trade codes.</b> That usually means they're forwarding signals. Each attempt was refused; nothing was placed.
              <ul className="adm-events">{d.codeSharing.map((m, i) => <li key={i}><span>{m.triedBy || 'Deleted account'} tried {m.pair || 'a signal'}</span><small>{when(m.at)}</small></li>)}</ul>
            </div>
          )}
          {error && <p className="dk-err" role="alert">{error}</p>}

          {u.role !== 'admin' && (
            <div className="adm-actions">
              <h4>Access</h4>
              <div className="adm-extend">
                <Seg value={days} onChange={setDays} label="Days to add" options={[[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year']]} />
                <Btn kind="primary" small disabled={!!busy} onClick={() => act('extend', { days }, `Added ${days} days`)}>{busy === 'extend' ? 'Adding…' : u.subscription.active ? 'Add days' : 'Give access'}</Btn>
              </div>
              <p className="muted dk-small">For refunds, partners and testers. Days are added on top of any time left. Card subscribers are managed in Stripe.</p>
              <div className="dk-btnrow">
                <SureBtn small disabled={!!busy || !u.device} sure="Tap again to reset" onConfirm={() => act('reset-device', null, 'Device lock reset')}>Reset device lock</SureBtn>
                <SureBtn small kind="danger" disabled={!!busy || !u.subscription.active} sure="Tap again: ends access now" onConfirm={() => act('cancel', null, 'Plan ended')}>End plan now</SureBtn>
              </div>
            </div>
          )}

          <div className="adm-actions">
            <h4>Account</h4>
            <div className="dk-btnrow">
              {!self && <SureBtn small disabled={!!busy} sure="Tap again to sign out" onConfirm={() => act('sign-out', null, 'Signed out everywhere')}>Sign out everywhere</SureBtn>}
              {!self && (u.role === 'admin'
                ? <SureBtn small kind="ghost" disabled={!!busy} sure="Tap again: remove admin" onConfirm={() => act('role', { role: 'user' }, 'Admin access removed')}>Remove admin access</SureBtn>
                : <SureBtn small kind="ghost" disabled={!!busy || !u.verified} sure="Tap again: make admin" onConfirm={() => act('role', { role: 'admin' }, 'Now an admin')}>Make admin</SureBtn>)}
            </div>
          </div>

          {d.payments.length > 0 && (
            <div className="adm-actions">
              <h4>Payments</h4>
              <div className="dk-rows">
                {d.payments.map((p) => (
                  <div key={p.id} className="dk-row">
                    <span className="dk-grow"><b>{PROVIDER[p.provider]} · {p.plan}</b><small>{when(p.created_at)}{p.receipt ? ` · ${p.receipt}` : ''}</small></span>
                    <span className="dk-num"><b>{p.currency} {p.amount.toLocaleString()}</b><small className={p.status === 'paid' ? 'up' : p.status === 'failed' ? 'down' : ''}>{p.status}</small></span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {d.events.length > 0 && (
            <div className="adm-actions">
              <h4>Recent activity</h4>
              <ul className="adm-events">{d.events.map((e, i) => <li key={i}><span>{e.type.replace(/_/g, ' ')}</span><small>{when(e.at)}</small></li>)}</ul>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

export default function Users({ initialFilter = 'all' }) {
  const [filter, setFilter] = useState(initialFilter);
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);

  const load = useCallback(async (more = false) => {
    setError('');
    try {
      const r = await api(`/admin/users?filter=${filter}&q=${encodeURIComponent(q.trim())}&offset=${more ? data?.users.length || 0 : 0}`);
      setData((d) => (more && d ? { users: [...d.users, ...r.users], hasMore: r.hasMore } : r));
    } catch (e) {
      setError(e.message);
    }
  }, [filter, q, data?.users.length]);

  useEffect(() => {
    const t = setTimeout(() => load(false), q ? 300 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, q]);

  return (
    <div className="dk-screen">
      <div className="adm-toolbar">
        <label className="adm-search">
          <Icon name="user" size={18} />
          <input className="input" type="search" placeholder="Search by email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search subscribers by email" />
        </label>
        <Seg value={filter} onChange={setFilter} label="Filter" options={FILTERS} />
      </div>
      {error && <p className="dk-err" role="alert">{error}</p>}
      {!data ? <p className="muted">Loading…</p> : !data.users.length ? (
        <div className="panel"><Empty icon="users" title={q ? 'No one matches that email' : 'Nobody here yet'}>{q ? 'Check the spelling, or clear the search.' : 'People show up here as soon as they create an account.'}</Empty></div>
      ) : (
        <Card className="dk-flush">
          <div className="adm-user-head" aria-hidden="true"><span>Email</span><span>Plan</span><span>Device</span><span>Channels</span></div>
          {data.users.map((u) => (
            <button type="button" key={u.id} className="adm-user" onClick={() => setOpen(u.id)}>
              <span className="adm-user-email"><b>{u.email}</b><small>Joined {day(u.createdAt)}{!u.verified ? ', not verified' : ''}</small></span>
              <span className="adm-user-plan"><PlanPill u={u} /></span>
              <span className="adm-user-device">{u.device || <span className="muted">Not activated</span>}</span>
              <span className="adm-user-ch">{u.channels.telegram && <Pill>Telegram</Pill>}{u.channels.discord && <Pill>Discord</Pill>}{u.tradingAccounts > 0 && <Pill>Broker</Pill>}{u.codeSharing && <Pill tone="sell">Shared codes {u.codeSharing.count}×</Pill>}</span>
              <Icon name="chevron" size={18} />
            </button>
          ))}
        </Card>
      )}
      {data?.hasMore && <Btn block kind="ghost" onClick={() => load(true)}>Show more</Btn>}
      {open && <Detail id={open} onClose={() => setOpen(null)} onChanged={() => load(false)} />}
    </div>
  );
}

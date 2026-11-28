import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { fmtKes, fmtUsd, PLAN_INFO, deviceIcon } from '../format.js';
import Icon from './Icon.jsx';
import { Alert, PasswordField, Spinner } from './ui.jsx';
import { SignalCards } from './LiveSignals.jsx';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const fmtTime = (d) => (d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const PROVIDER = { stripe: 'Card', mpesa: 'M-Pesa', crypto: 'Crypto', mock: 'Test', admin: 'Added by support' };

// ---------------------------------------------------------------------------
// Activity feed
// ---------------------------------------------------------------------------
const EVENTS = {
  signup: ['user', 'Account created'],
  login: ['key', 'Signed in'],
  login_google: ['key', 'Signed in with Google'],
  login_facebook: ['key', 'Signed in with Facebook'],
  login_apple: ['key', 'Signed in with Apple'],
  login_failed: ['alert', 'Failed sign-in attempt'],
  email_verified: ['mail', 'Email verified'],
  password_reset: ['key', 'Password reset'],
  password_changed: ['key', 'Password changed'],
  signed_out_others: ['logout', 'Signed out other sessions'],
  device_activated: ['device', 'Device activated'],
  device_switched: ['device', 'Plan moved to a new device'],
  payment_mpesa: ['phone', 'Paid with M-Pesa'],
  payment_crypto: ['coin', 'Paid with crypto'],
  payment_mock: ['card', 'Test payment'],
  connect_telegram: ['send', 'Telegram connected'],
  join_telegram: ['checkCircle', 'Joined the Telegram channel'],
  removed_telegram: ['lock', 'Removed from Telegram (plan ended)'],
  disconnect_telegram: ['send', 'Telegram disconnected'],
  connect_discord: ['chat', 'Discord connected'],
  removed_discord: ['lock', 'Discord role removed (plan ended)'],
  disconnect_discord: ['chat', 'Discord disconnected'],
};

export function ActivityFeed({ limit = 8 }) {
  const [events, setEvents] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    api('/me/activity').then((d) => setEvents(d.events)).catch(() => setEvents([]));
  }, []);
  const list = (events || []).filter((e) => EVENTS[e.type]);
  const shown = all ? list : list.slice(0, limit);
  return (
    <section className="panel feed" aria-labelledby="feed-h">
      <h2 id="feed-h">Recent activity</h2>
      {!events ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <p className="muted small">Nothing yet.</p>
      ) : (
        <ol className="feed-list">
          {shown.map((e, i) => {
            const [icon, label] = EVENTS[e.type];
            return (
              <li key={i} className={e.type === 'login_failed' ? 'is-warn' : ''}>
                <span className="feed-icon"><Icon name={icon} size={16} /></span>
                <span className="feed-body">
                  <span className="feed-text">{label}</span>
                  <time className="muted tiny" dateTime={e.at}>{fmtTime(e.at)}</time>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {list.length > limit && (
        <button type="button" className="link-btn small" onClick={() => setAll((a) => !a)}>{all ? 'Show less' : `Show all ${list.length}`}</button>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Signals tab
// ---------------------------------------------------------------------------
const RESULT = { open: 'Open', win: 'Win', loss: 'Loss', breakeven: 'Breakeven', expired: 'Expired', cancelled: 'Cancelled' };

export function SignalsTab({ closedOnly = false }) {
  const [status, setStatus] = useState(closedOnly ? 'closed' : 'open');
  const [rows, setRows] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setRows(null);
    api(`/me/signals?status=${status}`)
      .then((d) => {
        setRows(d.signals);
        setHasMore(d.hasMore);
      })
      .catch((err) => setError(err.message));
  }, [status]);

  async function more() {
    const d = await api(`/me/signals?status=${status}&offset=${rows.length}`);
    setRows((r) => [...r, ...d.signals]);
    setHasMore(d.hasMore);
  }

  return (
    <section className="panel results" aria-labelledby="sig-h">
      <div className="results-head">
        <h2 id="sig-h">{closedOnly ? 'Closed signals' : 'Signals'}</h2>
        {closedOnly ? <Link to="/track-record" className="small">Full track record</Link> : <div className="seg" role="tablist" aria-label="Signal status">
          {['open', 'closed'].map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} className={status === s ? 'is-active' : ''} onClick={() => setStatus(s)}>
              {s === 'open' ? 'Open' : 'Closed'}
            </button>
          ))}
        </div>}
      </div>
      <Alert>{error}</Alert>
      {!rows ? (
        <div className="empty"><Spinner label="Loading signals" /></div>
      ) : rows.length === 0 ? (
        <div className="empty">
          <h3>{status === 'open' ? 'No open signals right now' : 'No closed signals yet'}</h3>
          <p>{status === 'open' ? 'New signals appear here and in your Telegram or Discord the moment they go out.' : 'Signals show up here with their result once they hit the target or stop.'}</p>
        </div>
      ) : status === 'open' ? (
        <SignalCards list={rows} />
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Pair</th>
                  <th scope="col">Signal</th>
                  <th scope="col">Entry</th>
                  <th scope="col">Target{rows.some((r) => r.targets?.length > 1) ? 's' : ''}</th>
                  <th scope="col">Stop</th>
                  <th scope="col">Confidence</th>
                  <th scope="col">Result</th>
                  <th scope="col">{status === 'open' ? 'Sent' : 'Closed'}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="strong">{r.pair}{r.timeframe && <span className="muted tiny"> {r.timeframe}</span>}</td>
                    <td><span className={`signal ${r.direction === 'buy' ? 'is-up' : 'is-down'}`}>{r.signal}</span></td>
                    <td>{r.entryPrice ?? '—'}</td>
                    <td>{r.targets?.length ? r.targets.join(' / ') : r.takeProfit ?? '—'}</td>
                    <td>{r.stopLoss ?? '—'}</td>
                    <td>{r.confidence != null ? `${Math.round(r.confidence * 100)}%` : '—'}</td>
                    <td>
                      <span className={`result result-${r.status}`}>{RESULT[r.status]}</span>
                      {r.resultR != null ? (
                        <span className="muted tiny"> {r.resultR > 0 ? '+' : ''}{r.resultR}R</span>
                      ) : r.resultPips != null && <span className="muted tiny"> {r.resultPips > 0 ? '+' : ''}{r.resultPips} pips</span>}
                    </td>
                    <td className="muted">{fmtTime(status === 'open' ? r.issuedAt : r.resolvedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hasMore && <div className="table-foot"><button type="button" className="btn btn-secondary btn-sm" onClick={more}>Load more</button></div>}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Billing tab
// ---------------------------------------------------------------------------
const STATUS_PILL = { paid: 'pill-up', pending: 'pill-amber-soft', failed: 'pill-down', expired: '' };

export function BillingTab({ sub, onManage }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api('/me/payments').then(setData).catch(() => setData({ payments: [] }));
  }, []);
  const plan = PLAN_INFO[sub.plan];

  return (
    <div className="tab-grid">
      <section className="panel side-panel" aria-labelledby="bill-plan-h">
        <h2 id="bill-plan-h">Current plan</h2>
        <div className="kv"><span>Plan</span><strong>{plan?.name || '—'}</strong></div>
        <div className="kv"><span>Paid with</span><strong>{PROVIDER[sub.provider] || '—'}</strong></div>
        <div className="kv"><span>{sub.provider === 'stripe' ? 'Renews on' : 'Active until'}</span><strong>{fmtDate(sub.currentPeriodEnd)}</strong></div>
        <div className="kv"><span>Renewal</span><strong>{sub.provider === 'stripe' ? 'Automatic' : 'Pay again to extend'}</strong></div>
        {sub.canExtend && <Link to="/plans?renew=1" className="btn btn-primary btn-block"><Icon name="plus" size={18} /> Add more time</Link>}
        {sub.canManage && <button type="button" className="btn btn-secondary btn-block" onClick={onManage}><Icon name="card" size={18} /> Manage card billing</button>}
      </section>

      <section className="panel results" aria-labelledby="bill-h">
        <div className="results-head"><h2 id="bill-h">Payment history</h2></div>
        {!data ? (
          <div className="empty"><Spinner /></div>
        ) : data.payments.length === 0 ? (
          <div className="empty">
            <h3>No M-Pesa or crypto payments</h3>
            <p>{data.card ? 'Card payments and receipts are in the card billing portal.' : 'Payments you make appear here with their receipt.'}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th scope="col">Date</th><th scope="col">Plan</th><th scope="col">Method</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col">Reference</th></tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{fmtDate(p.createdAt)}</td>
                    <td>{PLAN_INFO[p.plan]?.name}</td>
                    <td>{PROVIDER[p.provider]}{p.payCurrency ? <span className="muted tiny"> {p.payCurrency.toUpperCase()}</span> : null}</td>
                    <td>{p.currency === 'KES' ? fmtKes(p.amount) : fmtUsd(p.amount)}</td>
                    <td><span className={`pill ${STATUS_PILL[p.status] || ''}`}>{p.status[0].toUpperCase() + p.status.slice(1)}</span></td>
                    <td className="muted mono-sm">{p.receipt || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account tab
// ---------------------------------------------------------------------------
export function AccountTab({ user, device }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [pwMsg, setPwMsg] = useState({});
  const [busy, setBusy] = useState(false);
  const [sessMsg, setSessMsg] = useState('');

  async function changePassword(e) {
    e.preventDefault();
    setPwMsg({});
    setBusy(true);
    try {
      await api('/me/password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
      setCur('');
      setNext('');
      setPwMsg({ ok: 'Password changed. Other sessions were signed out.' });
    } catch (err) {
      setPwMsg({ error: err.message });
    } finally {
      setBusy(false);
    }
  }
  async function signOutOthers() {
    setSessMsg('');
    const r = await api('/me/sign-out-others', { method: 'POST' });
    setSessMsg(r.signedOut ? `Signed out ${r.signedOut} other session${r.signedOut === 1 ? '' : 's'}.` : 'No other sessions were signed in.');
  }

  return (
    <div className="tab-grid tab-grid-even">
      <section className="panel side-panel" aria-labelledby="acct-h">
        <h2 id="acct-h">Profile</h2>
        <div className="kv"><span>Email</span><strong>{user.email}</strong></div>
        <div className="kv"><span>Email status</span><strong className="ok">{user.emailVerified ? 'Verified' : 'Not verified'}</strong></div>
        <h2 className="sub-h">Device and sessions</h2>
        <div className="device-row">
          <span className="node-icon"><Icon name={deviceIcon(device.label)} size={22} /></span>
          <div>
            <div className="strong small">This device</div>
            <div className="muted tiny">{device.label}</div>
          </div>
        </div>
        <p className="muted small">Your subscription is locked to this device. Signed in somewhere you shouldn't be? Sign out everywhere else.</p>
        <button type="button" className="btn btn-secondary btn-block" onClick={signOutOthers}><Icon name="logout" size={18} /> Sign out other sessions</button>
        <Alert tone="success">{sessMsg}</Alert>
      </section>

      <section className="panel side-panel" aria-labelledby="pw-h">
        <h2 id="pw-h">Password</h2>
        {user.hasPassword ? (
          <form className="stack" onSubmit={changePassword} noValidate>
            <PasswordField id="cur-pw" label="Current password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
            <PasswordField id="new-pw" label="New password" autoComplete="new-password" value={next} showStrength hint="At least 8 characters." onChange={(e) => setNext(e.target.value)} />
            <Alert>{pwMsg.error}</Alert>
            <Alert tone="success">{pwMsg.ok}</Alert>
            <button className="btn btn-primary" disabled={busy || !cur || next.length < 8}>{busy ? 'Saving…' : 'Change password'}</button>
          </form>
        ) : (
          <p className="muted small">You sign in with Google, Facebook or Apple, so there's no password to change.</p>
        )}
      </section>
    </div>
  );
}

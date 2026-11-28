// Auto-trading for subscribers: connect a broker by account ID, then press "Place trade" on a signal
// (here, in Telegram or in Discord) and the order is placed on that account with the signal's stop and target.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { ALL_PAIRS, BROKERS } from '../content.js';
import Icon from './Icon.jsx';
import { Alert, Field, PasswordField, Spinner } from './ui.jsx';
import { Sheet } from '../desk/ui/kit.jsx';

export const KIND_LABEL = (a) => (a.kind === 'metaapi' ? (a.platform || 'mt5').toUpperCase() : a.kind === 'oanda' ? 'OANDA' : a.kind === 'deriv' ? 'Deriv' : 'Paper');
const STATUS = {
  pending_setup: ['pill-amber-soft', 'Needs your password'],
  connecting: ['', 'Connecting…'],
  connected: ['pill-up', 'Connected'],
  error: ['pill-down', 'Connection problem'],
};
const REQ_STATUS = {
  executed: ['pill-up', 'Placed'],
  failed: ['pill-down', 'Failed'],
  skipped: ['', 'Skipped'],
  expired: ['', 'Expired'],
  rejected: ['pill-amber-soft', 'Not sent'],
  executing: ['pill-amber-soft', 'Placing…'],
};
const VIA = { code: 'Trade code', site: 'Website', telegram: 'Telegram', discord: 'Discord', auto: 'Automatic', rules: 'Your rules' };
const fmtTime = (d) => (d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** "0.10 lots" or "5.00 USD × 100" (Deriv Multipliers). */
export const sizeOf = (r) =>
  r.account?.kind === 'deriv' ? `${Number(r.stake ?? r.volume).toFixed(2)} ${r.account.currency || 'USD'} × ${r.account.multiplier}` : `${r.volume} lots`;
const brokerOf = (a) => a?.brokerName || a?.label || 'your broker';

/** Accounts, pending trades and history, shared by the signal board, My trades and Brokers. */
export function useTrading() {
  const [data, setData] = useState(null);
  const [pending, setPending] = useState([]);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      const [a, p, h] = await Promise.all([api('/trading/accounts'), api('/trading/requests?status=pending'), api('/trading/requests')]);
      setData(a);
      setPending(p.requests);
      setHistory(h.requests);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);
  useEffect(() => {
    reload();
    const t = setInterval(reload, 8000);
    return () => clearInterval(t);
  }, [reload]);

  const accounts = data?.accounts || [];
  return {
    loaded: Boolean(data),
    accounts,
    brokers: data?.brokers || {},
    approvalMinutes: data?.approvalMinutes || 5,
    pending,
    history: history || [],
    historyLoaded: Boolean(history),
    error,
    reload,
    connected: accounts.filter((a) => a.status === 'connected'),
    live: accounts.filter((a) => a.status === 'connected' && a.enabled),
    replace: (acc) => setData((d) => ({ ...d, accounts: d.accounts.map((x) => (x.id === acc.id ? acc : x)) })),
    add: (acc) => setData((d) => ({ ...d, accounts: [...d.accounts, acc] })),
    remove: (id) => setData((d) => ({ ...d, accounts: d.accounts.filter((x) => x.id !== id) })),
  };
}

export function useCountdown(until) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ms = new Date(until).getTime() - now;
  if (ms <= 0) return null;
  return `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
/** The two big buttons on a signal: Place trade (sends the order to the broker now) and Skip. */
export function PlaceTrade({ r, onDone, compact }) {
  const left = useCountdown(r.expiresAt);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  async function act(action) {
    setError('');
    setBusy(action);
    try {
      const res = await api(`/trading/requests/${r.id}/${action}`, { method: 'POST' });
      if (res.status === 'failed') setError(`Not placed: ${res.error}`);
      await onDone?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className={`kx-place ${compact ? 'is-compact' : ''}`}>
      <div className="kx-place-btns">
        <button type="button" className="kx-yes" onClick={() => act('approve')} disabled={!left || !!busy}>
          <span>{busy === 'approve' ? 'Placing…' : 'Place trade'}</span>
          <small>{sizeOf(r)}</small>
        </button>
        <button type="button" className="kx-no" onClick={() => act('skip')} disabled={!left || !!busy}>
          <span>{busy === 'skip' ? 'Skipping…' : 'Skip'}</span>
          <small>{left ? `${left} left` : 'Expired'}</small>
        </button>
      </div>
      <p className="kx-place-note">{r.symbol} on {brokerOf(r.account)}, stop {r.stopLoss ?? '—'}, target {r.takeProfit ?? '—'}</p>
      <Alert>{error}</Alert>
    </div>
  );
}

/** What happened to a trade on a signal, for the signal card. */
export function TradeOutcome({ r }) {
  const [cls, text] = REQ_STATUS[r.status] || ['', r.status];
  const detail = r.status === 'executed'
    ? `${sizeOf(r)} on ${brokerOf(r.account)}${r.brokerOrderId ? `, order ${r.brokerOrderId}` : ''}`
    : r.error ? cap(r.error) : r.status === 'skipped' ? `You skipped this one${r.decidedVia && r.decidedVia !== 'site' ? ` in ${VIA[r.decidedVia]}` : ''}` : r.status === 'expired' ? 'Not answered in time, nothing was placed' : '';
  return (
    <div className={`kx-outcome is-${r.status}`}>
      <span className={`pill ${cls}`}>{text}</span>
      <span>{detail}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
function RiskConfirm({ onConfirm, onCancel, busy }) {
  const [checks, setChecks] = useState([false, false, false]);
  const items = [
    'Trading currencies, gold, crypto and indices is risky and I can lose money.',
    'Signals can be wrong. Orders go in at the market price, which can differ from the signal’s entry.',
    'I chose the trade size and limits for this account myself and can turn it off at any time.',
  ];
  return (
    <div className="risk">
      <h4>Before you turn on trading</h4>
      {items.map((t, i) => (
        <label key={i} className="check">
          <input type="checkbox" checked={checks[i]} onChange={(e) => setChecks((c) => c.map((v, j) => (j === i ? e.target.checked : v)))} />
          <span>{t}</span>
        </label>
      ))}
      <div className="row">
        <button type="button" className="btn btn-primary btn-sm" disabled={!checks.every(Boolean) || busy} onClick={onConfirm}>I understand, turn it on</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function AccountCard({ a, onChange, onRemoved }) {
  const deriv = a.kind === 'deriv';
  const [rules, setRules] = useState({
    mode: a.mode, lotSize: a.lotSize, maxLot: a.maxLot, maxOpenTrades: a.maxOpenTrades, symbolSuffix: a.symbolSuffix,
    requireStopLoss: a.requireStopLoss, allowedPairs: a.allowedPairs, tpLevel: a.tpLevel || 1, stake: a.stake ?? 5, multiplier: a.multiplier ?? 100,
  });
  const [open, setOpen] = useState(false);
  const [risk, setRisk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({});
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function patch(body, okText) {
    setMsg({});
    setBusy(true);
    try {
      const { account } = await api(`/trading/accounts/${a.id}`, { method: 'PATCH', body });
      onChange(account);
      if (okText) setMsg({ ok: okText });
      return true;
    } catch (err) {
      setMsg({ error: err.message });
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function loginLink() {
    const win = window.open('', '_blank');
    try {
      const { configurationLink } = await api(`/trading/accounts/${a.id}/login-link`, { method: 'POST' });
      if (win) win.location.href = configurationLink;
      else window.location.href = configurationLink;
    } catch (err) {
      win?.close();
      setMsg({ error: err.message });
    }
  }
  async function refresh() {
    setBusy(true);
    try {
      const { account } = await api(`/trading/accounts/${a.id}/refresh`, { method: 'POST' });
      onChange(account);
      if (account.status !== 'connected') setMsg({ ok: account.status === 'pending_setup' ? "We haven't received your password yet." : account.status === 'error' ? '' : 'Still connecting. This can take a few minutes.' });
      else setMsg({ ok: 'Connected.' });
    } catch (err) {
      setMsg({ error: err.message });
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    await api(`/trading/accounts/${a.id}`, { method: 'DELETE' });
    onRemoved(a.id);
  }
  function toggle() {
    if (a.enabled) return patch({ enabled: false });
    if (!a.riskAccepted) return setRisk(true);
    return patch({ enabled: true });
  }
  const togglePair = (p) =>
    setRules((r) => ({ ...r, allowedPairs: r.allowedPairs.includes(p) ? r.allowedPairs.filter((x) => x !== p) : [...r.allowedPairs, p] }));
  const setR = (k) => (e) => setRules((r) => ({ ...r, [k]: e.target.value }));

  const [pillClass, pillText] = STATUS[a.status] || ['', a.status];
  const idLine = [
    a.brokerName && a.brokerName !== a.label && a.brokerName,
    deriv ? a.brokerAccountId && `ID ${a.brokerAccountId}` : a.login && `Account ${a.login}`,
    a.server,
    deriv ? (a.environment === 'demo' ? 'Demo' : 'Real money') : a.environment && (a.environment === 'live' ? 'Live' : 'Practice'),
    a.currency,
  ].filter(Boolean).join(' · ') || 'Simulated fills';
  const sizeSummary = deriv ? `${a.stake} ${a.currency || 'USD'} × ${a.multiplier}` : `${a.lotSize} lots`;

  return (
    <article className={`panel broker ${a.enabled ? 'is-on' : ''}`}>
      <header className="broker-head">
        <span className={`broker-badge kind-${a.kind}`}>{KIND_LABEL(a)}</span>
        <div className="broker-title">
          <h3>{a.label}</h3>
          <p className="muted tiny">{idLine}</p>
        </div>
        <span className={`pill ${pillClass}`}>{pillText}</span>
      </header>

      {a.status === 'pending_setup' && (
        <div className="stack-tight">
          <p className="small">
            Last step: type your {KIND_LABEL(a)} trading password on MetaApi’s secure page{a.login ? ` for account ${a.login}` : ''}. It goes to the
            connection service, never to us.
          </p>
          <div className="row">
            <button type="button" className="btn btn-primary btn-sm" onClick={loginLink}><Icon name="lock" size={16} /> Enter password securely</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={refresh} disabled={busy}><Icon name="refresh" size={16} /> I’ve done it, check now</button>
          </div>
        </div>
      )}
      {(a.status === 'connecting' || a.status === 'error') && (
        <div className="stack-tight">
          <p className="small">
            {a.status === 'connecting' ? 'Connecting to your broker. This usually takes a few minutes.' : `We couldn't reach your broker: ${a.statusDetail || 'unknown problem'}.`}
            {a.status === 'error' && deriv && ' Create a new API token on Deriv and link the account again.'}
          </p>
          <div className="row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={refresh} disabled={busy}><Icon name="refresh" size={16} /> Check again</button>
            {a.kind === 'metaapi' && <button type="button" className="btn btn-ghost btn-sm" onClick={loginLink}>Re-enter password</button>}
          </div>
        </div>
      )}

      {a.status === 'connected' && (
        <>
          <div className="switch-row">
            <div>
              <strong>Trade signals on this account</strong>
              <p className="muted small">
                {a.enabled ? (a.mode === 'auto' ? 'On. Every signal is placed automatically within your rules.' : 'On. Each signal waits for you to press Place trade.') : 'Off. Nothing is placed on this account.'}
              </p>
            </div>
            <button type="button" role="switch" aria-checked={a.enabled} aria-label="Trade signals on this account" className={`switch ${a.enabled ? 'is-on' : ''}`} onClick={toggle} disabled={busy}>
              <span />
            </button>
          </div>
          {risk && <RiskConfirm busy={busy} onCancel={() => setRisk(false)} onConfirm={async () => (await patch({ acceptRisk: true, enabled: true })) && setRisk(false)} />}

          <button type="button" className="rules-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Trade settings
            <span className="muted small">
              {a.mode === 'auto' ? 'Automatic' : 'Ask me each time'}, {sizeSummary}, close at TP{a.tpLevel || 1}, max {a.maxOpenTrades} open
            </span>
            <Icon name="chevronDown" size={18} />
          </button>
          {open && (
            <form
              className="rules"
              onSubmit={(e) => {
                e.preventDefault();
                const body = { ...rules, maxOpenTrades: Number(rules.maxOpenTrades), tpLevel: Number(rules.tpLevel) };
                if (deriv) Object.assign(body, { stake: Number(rules.stake), multiplier: Number(rules.multiplier) });
                else Object.assign(body, { lotSize: Number(rules.lotSize), maxLot: Number(rules.maxLot) });
                if (deriv) { delete body.lotSize; delete body.maxLot; delete body.symbolSuffix; } else { delete body.stake; delete body.multiplier; }
                patch(body, 'Settings saved.');
              }}
            >
              <fieldset className="radio-cards">
                <legend>When a signal arrives</legend>
                <label className={rules.mode === 'manual' ? 'is-picked' : ''}>
                  <input type="radio" name={`mode-${a.id}`} checked={rules.mode === 'manual'} onChange={() => setRules((r) => ({ ...r, mode: 'manual' }))} />
                  <strong>Ask me each time</strong>
                  <span className="muted small">Press Place trade on the signal, in Telegram or Discord.</span>
                </label>
                <label className={rules.mode === 'auto' ? 'is-picked' : ''}>
                  <input type="radio" name={`mode-${a.id}`} checked={rules.mode === 'auto'} onChange={() => setRules((r) => ({ ...r, mode: 'auto' }))} />
                  <strong>Place automatically</strong>
                  <span className="muted small">No button to press. Still follows every setting below.</span>
                </label>
              </fieldset>
              <fieldset className="seg-field">
                <legend className="field-label-text">Close the trade at</legend>
                <div className="seg">
                  {[1, 2, 3].map((n) => (
                    <button key={n} type="button" className={Number(rules.tpLevel) === n ? 'is-active' : ''} aria-pressed={Number(rules.tpLevel) === n} onClick={() => setRules((r) => ({ ...r, tpLevel: n }))}>
                      TP{n}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="rules-grid">
                {deriv ? (
                  <>
                    <Field id={`stake-${a.id}`} label={`Stake per trade (${a.currency || 'USD'})`} type="number" step="0.5" min="1" value={rules.stake} onChange={setR('stake')} hint="The most one trade can lose." />
                    <Field id={`mult-${a.id}`} label="Multiplier" type="number" step="1" min="1" value={rules.multiplier} onChange={setR('multiplier')} hint="Allowed values depend on the market, e.g. 50, 100, 200." />
                  </>
                ) : (
                  <>
                    <Field id={`lot-${a.id}`} label="Lot size per trade" type="number" step="0.01" min="0.01" value={rules.lotSize} onChange={setR('lotSize')} />
                    <Field id={`max-${a.id}`} label="Maximum lot size" type="number" step="0.01" min="0.01" value={rules.maxLot} onChange={setR('maxLot')} />
                  </>
                )}
                <Field id={`open-${a.id}`} label="Max open trades" type="number" min="1" max="50" value={rules.maxOpenTrades} onChange={setR('maxOpenTrades')} />
                {a.kind === 'metaapi' && (
                  <Field id={`suf-${a.id}`} label="Symbol ending (optional)" placeholder="e.g. m or .pro" hint={`EURUSD becomes EURUSD${rules.symbolSuffix || ''}`} value={rules.symbolSuffix} onChange={setR('symbolSuffix')} />
                )}
              </div>
              <label className="check">
                <input type="checkbox" checked={rules.requireStopLoss} onChange={(e) => setRules((r) => ({ ...r, requireStopLoss: e.target.checked }))} />
                <span>Only place signals that have a stop loss (recommended)</span>
              </label>
              <fieldset className="pair-pick">
                <legend>Markets to trade <span className="muted small">{rules.allowedPairs.length ? `${rules.allowedPairs.length} selected` : 'None selected = all markets'}</span></legend>
                <div className="pair-chips">
                  {ALL_PAIRS.map((p) => (
                    <button key={p.pair} type="button" aria-pressed={rules.allowedPairs.includes(p.pair)} className={`chip ${rules.allowedPairs.includes(p.pair) ? 'is-active' : ''}`} onClick={() => togglePair(p.pair)}>
                      {p.pair}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="row">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
              </div>
            </form>
          )}
        </>
      )}

      <Alert>{msg.error}</Alert>
      <Alert tone="success">{msg.ok}</Alert>

      {confirmRemove ? (
        <div className="row">
          <span className="small">Remove this account? Nothing will be placed on it anymore.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={remove}>Remove</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmRemove(false)}>Cancel</button>
        </div>
      ) : (
        <button type="button" className="link-btn broker-remove" onClick={() => setConfirmRemove(true)}>Remove account</button>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------
/** The form for one broker: account ID first, then whatever that broker needs to trade. */
function ConnectSheet({ broker, onClose, onAdded }) {
  const mt = broker.kind === 'mt5';
  const [f, setF] = useState({ platform: 'mt5', login: '', server: broker.servers?.[0] || '', accountId: '', token: '', environment: 'practice', label: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (mt && !/^\d{4,15}$/.test(f.login.trim())) return setError('Enter your account number: the digits you log in to MetaTrader with.');
    if (broker.kind === 'deriv' && !/^[A-Za-z]{2,6}\d{3,12}$/.test(f.accountId.trim())) return setError('Enter your Deriv account ID, like CR1234567 or VRTC1234567.');
    setBusy(true);
    const win = mt ? window.open('', '_blank') : null;
    try {
      const body =
        broker.kind === 'deriv' ? { kind: 'deriv', accountId: f.accountId.trim(), token: f.token.trim(), label: f.label }
          : broker.kind === 'oanda' ? { kind: 'oanda', accountId: f.accountId.trim(), token: f.token.trim(), environment: f.environment, label: f.label }
            : broker.kind === 'paper' ? { kind: 'paper', label: f.label }
              : { kind: f.platform, login: f.login.trim(), server: f.server.trim(), brokerName: broker.id === 'other-mt' ? '' : broker.name, label: f.label };
      const res = await api('/trading/accounts', { method: 'POST', body });
      if (res.configurationLink) {
        if (win) win.location.href = res.configurationLink;
        else window.open(res.configurationLink, '_blank');
      }
      // MT brokers: suggest the usual symbol ending (Exness "m" accounts).
      if (broker.suffix && res.account.status) await api(`/trading/accounts/${res.account.id}`, { method: 'PATCH', body: { symbolSuffix: broker.suffix } }).then((r) => onAdded(r.account)).catch(() => onAdded(res.account));
      else onAdded(res.account);
      onClose();
    } catch (err) {
      win?.close();
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onClose={onClose} title={`Connect ${broker.name}`}>
      <form className="stack" onSubmit={submit} noValidate>
        {broker.kind === 'deriv' && (
          <>
            <Field id="b-id" label="Deriv account ID" placeholder="CR1234567" autoCapitalize="characters" value={f.accountId} onChange={set('accountId')} hint="Top right on Deriv, next to your balance. Real accounts start with CR, demo with VRTC." />
            <PasswordField id="b-token" label="API token" autoComplete="off" value={f.token} onChange={set('token')} hint="On Deriv: Account settings, API token. Tick Read and Trade, create it with this account selected, then copy it here. Stored encrypted." />
            <a className="small" href="https://app.deriv.com/account/api-token" target="_blank" rel="noopener noreferrer">Open Deriv’s API token page</a>
          </>
        )}
        {mt && (
          <>
            <fieldset className="seg-field">
              <legend className="field-label-text">Platform</legend>
              <div className="seg">
                {['mt5', 'mt4'].map((p) => (
                  <button key={p} type="button" className={f.platform === p ? 'is-active' : ''} aria-pressed={f.platform === p} onClick={() => setF((x) => ({ ...x, platform: p }))}>{p.toUpperCase()}</button>
                ))}
              </div>
            </fieldset>
            <Field id="b-login" label={`${broker.id === 'other-mt' ? '' : broker.name + ' '}account number`} inputMode="numeric" placeholder="81234567" value={f.login} onChange={set('login')} hint="The number you log in to MetaTrader with." />
            <Field id="b-server" label="Server" list={`srv-${broker.id}`} placeholder="e.g. Exness-MT5Real8" value={f.server} onChange={set('server')} hint="Exactly as on the MetaTrader login screen or in your broker's welcome email." />
            {broker.servers?.length > 0 && <datalist id={`srv-${broker.id}`}>{broker.servers.map((s) => <option key={s} value={s} />)}</datalist>}
            <Alert tone="info">Next, a secure page opens where you type only your trading password. It goes to MetaApi, the service that connects to MetaTrader, never to us.</Alert>
          </>
        )}
        {broker.kind === 'oanda' && (
          <>
            <Field id="b-oid" label="OANDA account ID" placeholder="101-004-1234567-001" value={f.accountId} onChange={set('accountId')} />
            <PasswordField id="b-otoken" label="API token" autoComplete="off" value={f.token} onChange={set('token')} hint="OANDA: Manage API Access. Stored encrypted." />
            <fieldset className="seg-field">
              <legend className="field-label-text">Account type</legend>
              <div className="seg">
                {['practice', 'live'].map((env) => (
                  <button key={env} type="button" className={f.environment === env ? 'is-active' : ''} aria-pressed={f.environment === env} onClick={() => setF((x) => ({ ...x, environment: env }))}>{env === 'live' ? 'Live' : 'Practice'}</button>
                ))}
              </div>
            </fieldset>
          </>
        )}
        {broker.kind === 'paper' && <p className="muted">A paper account fills every trade at the signal price, so you can try Place trade without a broker or money.</p>}
        <Field id="b-label" label="Name (optional)" placeholder={`e.g. My ${broker.name}`} value={f.label} onChange={set('label')} />
        <Alert>{error}</Alert>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Connecting…' : mt ? 'Continue to password' : broker.kind === 'paper' ? 'Add paper account' : 'Connect account'}</button>
      </form>
    </Sheet>
  );
}

const KIND_ENABLED = (brokers, kind) => (kind === 'mt5' ? brokers.metaapi : brokers[kind]);

/** Brokers tab: connected accounts, then every broker you can connect. */
export function BrokersView({ t }) {
  const [pick, setPick] = useState(null);
  if (!t.loaded) return <div className="panel empty"><Spinner label="Loading your brokers" /></div>;
  const available = BROKERS.filter((b) => KIND_ENABLED(t.brokers, b.kind));
  return (
    <div className="kx-stack">
      <Alert>{t.error}</Alert>
      {t.accounts.length === 0 && (
        <section className="kx-hero">
          <div>
            <h2>Trade signals on your own broker</h2>
            <p>Add your broker account ID once. When a signal comes in, press <b>Place trade</b> and the order goes to your account with the stop loss and target already set.</p>
          </div>
          <ol className="kx-steps">
            <li><b>Add your account ID</b><span>Deriv, Exness, IC Markets, XM, any MT4/MT5 broker or OANDA.</span></li>
            <li><b>Choose your size</b><span>Lots or stake per trade, which target to close at, and a limit on open trades.</span></li>
            <li><b>Press Place trade</b><span>On the signal here, or in Telegram or Discord. Skip anything you don’t like.</span></li>
          </ol>
        </section>
      )}
      {t.accounts.length > 0 && (
        <section className="kx-stack" aria-labelledby="mine-h">
          <div className="kx-sec-head"><h2 id="mine-h">Your accounts</h2><span className="muted small">Unanswered trades expire after {t.approvalMinutes} minutes</span></div>
          <div className="brokers">
            {t.accounts.map((a) => <AccountCard key={a.id} a={a} onChange={t.replace} onRemoved={t.remove} />)}
          </div>
        </section>
      )}
      <section className="kx-stack" aria-labelledby="add-h">
        <div className="kx-sec-head"><h2 id="add-h">{t.accounts.length ? 'Connect another broker' : 'Pick your broker'}</h2></div>
        {!available.length ? <p className="muted">Connecting brokers isn't available yet.</p> : (
          <div className="kx-broker-grid">
            {available.map((b) => (
              <button key={b.id} type="button" className="kx-broker" onClick={() => setPick(b)}>
                <span className={`kx-broker-mark is-${b.kind}`} aria-hidden="true">{b.mark || b.name.slice(0, 2)}</span>
                <span className="kx-broker-text"><b>{b.name}</b><small>{b.note}</small><small className="kx-broker-mk">{b.markets}</small></span>
                <Icon name="chevronRight" size={18} />
              </button>
            ))}
          </div>
        )}
        <p className="muted small">We never ask for your broker password. MetaTrader passwords go to MetaApi’s secure page; Deriv and OANDA use API tokens you can delete any time on their sites.</p>
      </section>
      {pick && <ConnectSheet broker={pick} onClose={() => setPick(null)} onAdded={(a) => { t.add(a); t.reload(); }} />}
    </div>
  );
}

/** My trades tab: trades waiting for you, then everything placed, skipped or blocked. */
export function TradesView({ t, goBrokers }) {
  return (
    <div className="kx-stack">
      <Alert>{t.error}</Alert>
      <section className="kx-stack" aria-labelledby="wait-h">
        <div className="kx-sec-head"><h2 id="wait-h">Waiting for you</h2><span className="muted small">You can also answer in Telegram or Discord</span></div>
        {t.pending.length === 0 ? (
          <div className="kx-empty">
            <b>No trades waiting</b>
            <span>{t.live.length ? 'New signals for your accounts show up here with a Place trade button.' : 'Connect a broker and turn it on to trade signals from here.'}</span>
            {!t.live.length && <button type="button" className="btn btn-primary btn-sm" onClick={goBrokers}>Connect a broker</button>}
          </div>
        ) : (
          <div className="kx-grid">
            {t.pending.map((r) => (
              <article key={r.id} className="kx-card">
                <div className="kx-card-head">
                  <span className={`kx-dir ${r.direction === 'buy' ? 'is-buy' : 'is-sell'}`}>{r.direction === 'buy' ? 'Buy' : 'Sell'}</span>
                  <b className="kx-card-title">{r.pair}</b>
                  {r.timeframe && <span className="muted small">{r.timeframe}</span>}
                </div>
                <div className="kx-mini-levels">
                  <span>Entry <b>{r.entryPrice ?? 'Market'}</b></span><span>Stop <b>{r.stopLoss ?? '—'}</b></span><span>Target <b>{r.takeProfit ?? '—'}</b></span>
                </div>
                <PlaceTrade r={r} onDone={t.reload} />
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel results" aria-labelledby="exec-h">
        <div className="results-head"><h2 id="exec-h">Trade history</h2></div>
        {!t.historyLoaded ? (
          <div className="empty"><Spinner /></div>
        ) : t.history.length === 0 ? (
          <div className="empty"><h3>Nothing placed yet</h3><p>Trades placed on your accounts, and anything skipped or not sent, shows up here.</p></div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th scope="col">Time</th><th scope="col">Trade</th><th scope="col">Account</th><th scope="col">Status</th><th scope="col">From</th><th scope="col">Details</th></tr>
              </thead>
              <tbody>
                {t.history.map((r) => {
                  const [cls, text] = REQ_STATUS[r.status] || ['', r.status];
                  return (
                    <tr key={r.id}>
                      <td className="muted">{fmtTime(r.executedAt || r.createdAt)}</td>
                      <td>
                        <span className={`signal ${r.direction === 'buy' ? 'is-up' : 'is-down'}`}>{r.direction === 'buy' ? 'Buy' : 'Sell'}</span>{' '}
                        <strong>{sizeOf(r)}</strong> <span className="muted">{r.symbol}</span>
                        {r.locked && <span className="kx-lock-tag is-inline" title="Levels stay private until the signal closes; your broker shows them">Code-locked</span>}
                      </td>
                      <td>{r.account.label}</td>
                      <td><span className={`pill ${cls}`}>{text}</span></td>
                      <td className="muted">{VIA[r.decidedVia] || '—'}</td>
                      <td className="muted small detail-cell">{cap(r.error) || (r.brokerOrderId ? `Order ${r.brokerOrderId}${r.fillPrice ? ` at ${r.fillPrice}` : ''}` : '—')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// The subscriber's signal board: filter chips with counts, then one card per open signal.
// Each card lists TP1–TP3 with how often past signals reached them, the live price, and, when the
// subscriber has a broker connected, the Place trade / Skip buttons for that signal.
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { live } from '../desk/core/deriv.js';
import { derivSymbol, useLivePrices } from './LiveSignals.jsx';
import { PlaceTrade, TradeOutcome } from './TradingTab.jsx';
import Icon from './Icon.jsx';

const GROUPS = [
  ['forex', 'Forex'],
  ['gold', 'Gold & metals'],
  ['crypto', 'Crypto'],
  ['indices', 'Indices'],
];
export function groupOf(s) {
  const p = s.pair || '';
  if (/XAU|XAG|XPT|XPD/.test(p)) return 'gold';
  if (/BTC|ETH|SOL|XRP|LTC|DOGE|BNB|ADA/.test(p) || /^cry/.test(s.symbol || '')) return 'crypto';
  if (!p.includes('/')) return 'indices';
  return 'forex';
}
const TF_ORDER = ['1M', '5M', '15M', '30M', '1H', 'H1', '4H', 'H4', '1D', 'D1'];
const tfLabel = (t) => ({ H1: '1H', H4: '4H', D1: '1D', M15: '15M', M5: '5M', M30: '30M' }[String(t || '').toUpperCase()] || String(t || '').toUpperCase());

const decimals = (x) => {
  const s = String(x ?? '');
  return s.includes('.') ? s.split('.')[1].length : 0;
};
const ago = (t) => {
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
};

/* Small square mark for a market: the two currencies, or the asset code. */
function Thumb({ s }) {
  const g = groupOf(s);
  const [a, b] = (s.pair || '').split('/');
  const code = b ? a : (s.pair || '').replace(/[^A-Z0-9]/gi, '').replace(/Index$/i, '').slice(0, 4);
  return (
    <span className={`kx-thumb is-${g}`} aria-hidden="true">
      <b>{(g === 'indices' ? code.replace(/[a-z]+/g, '').slice(0, 3) || 'IDX' : code).slice(0, 4)}</b>
      {b && <small>{b}</small>}
    </span>
  );
}

/** Your personal codes for code-locked signals, by signal id. */
function useCodes() {
  const [codes, setCodes] = useState({});
  const [minRR, setMinRR] = useState(2);
  const load = () =>
    api('/trading/codes')
      .then((d) => {
        setCodes(Object.fromEntries(d.codes.map((c) => [c.signalId, c])));
        setMinRR(d.minRR);
      })
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);
  return { codes, minRR, reload: load };
}

/** Paste a code → the trade goes to your broker. Used on each locked card and in the bar above the board. */
function CodeForm({ onDone, compact, placeholder = 'AIS-XXXX-XXXX-XXXX' }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function submit(e) {
    e.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api('/trading/codes/redeem', { method: 'POST', body: { code } });
      setMsg(r.status === 'executed' ? { ok: true, text: `Placed: ${r.pair} on ${r.account.label}.` } : { text: `Not placed: ${r.error || 'your broker refused the order'}.` });
      if (r.status === 'executed') setCode('');
      onDone?.();
    } catch (err) {
      setMsg({ text: err.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className={`kx-codeform ${compact ? 'is-compact' : ''}`} onSubmit={submit}>
      <label className="sr-only" htmlFor={compact ? undefined : 'code-bar'}>Trade code</label>
      <input
        id={compact ? undefined : 'code-bar'}
        className="input mono"
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck="false"
        aria-label="Trade code"
      />
      <button type="submit" className="kx-yes" disabled={busy || code.replace(/[^A-Z0-9]/gi, '').length < 12}>{busy ? 'Placing…' : 'Place trade'}</button>
      {msg && <p className={`kx-codeform-msg ${msg.ok ? 'is-ok' : 'is-bad'}`} role="status">{msg.text}</p>}
    </form>
  );
}

/** A code-locked (high-reward) signal: levels stay private, your personal code places it. */
function LockedCard({ s, code, requests, accounts, goBrokers, onTrade }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const sym = derivSymbol(s);
  const last = sym ? live[sym] : undefined;
  const done = requests.find((r) => ['executed', 'executing'].includes(r.status));
  const failed = !done && requests.find((r) => r.status === 'failed');
  const via = (code?.sentVia || []).map((v) => (v === 'telegram' ? 'Telegram' : 'Discord')).join(' and ');
  return (
    <article className="kx-card is-locked">
      <div className="kx-card-head">
        <Thumb s={s} />
        <div className="kx-card-name">
          <b className="kx-card-title">{s.pair}</b>
          <span className="kx-card-sub">
            <span className="kx-lock-tag"><Icon name="lock" size={13} strokeWidth={2.4} /> Code-locked</span>
            {s.timeframe && <span>{tfLabel(s.timeframe)}</span>}
            <span>{ago(s.issuedAt)}</span>
          </span>
        </div>
        <span className="kx-price">
          <b>{s.rewardRatio != null ? `${s.rewardRatio.toFixed(1)}R` : '2R+'}</b>
          <small>reward</small>
        </span>
      </div>

      <div className="kx-outcomes kx-hidden-levels" aria-label="Levels are private for this signal">
        {['Direction', 'Entry', 'Stop', 'TP1', 'TP2'].map((l) => (
          <div key={l} className="kx-outcome-row"><span className="kx-o-name">{l}</span><span className="kx-redact" aria-hidden="true" /></div>
        ))}
        <p className="kx-hidden-note"><Icon name="lock" size={15} /> Private until it closes. Your code places it with the stop and target already set.</p>
      </div>
      {last != null && <p className="kx-card-note">Live price {Number(last).toFixed(Math.abs(last) >= 1000 ? 2 : Math.abs(last) >= 20 ? 3 : 5)}</p>}

      {done ? (
        <div className="kx-outcome is-executed kx-placed" role="status"><Icon name="checkCircle" size={18} /> Placed on {done.account?.label || 'your broker'} with your code. Levels are on your broker.</div>
      ) : !accounts.length ? (
        <button type="button" className="kx-connect" onClick={goBrokers}>Connect a broker, then paste your code</button>
      ) : (
        <>
          {failed && <p className="kx-codeform-msg is-bad">Last try not placed: {failed.error}. Paste the code again to retry.</p>}
          <CodeForm compact onDone={onTrade} placeholder="Paste your trade code" />
        </>
      )}

      <div className="kx-card-foot">
        {code ? (
          shown ? (
            <span className="kx-mycode">
              <code className="mono">{code.code}</code>
              <button type="button" className="kx-link" onClick={() => navigator.clipboard?.writeText(code.code).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</button>
            </span>
          ) : (
            <button type="button" className="kx-link" onClick={() => setShown(true)}>Show my code</button>
          )
        ) : <span />}
        <span className="kx-setup">{via ? `Also sent to your ${via}` : 'Only works on your account'}</span>
      </div>
    </article>
  );
}

function MarketCard({ s, stats, requests, accounts, goBrokers, onTrade }) {
  const [copied, setCopied] = useState(false);
  const sym = derivSymbol(s);
  let dp = Math.max(decimals(s.entryPrice), decimals(s.stopLoss), ...(s.targets || []).map(decimals));
  if (dp > 6) dp = Math.abs(s.entryPrice) >= 1000 ? 2 : Math.abs(s.entryPrice) >= 20 ? 3 : 5;
  const fmt = (v) => (v == null || !Number.isFinite(+v) ? '–' : (+v).toFixed(dp));
  const buy = s.direction === 'buy';
  const tps = s.targets?.length ? s.targets : [s.takeProfit].filter((x) => x != null);
  const last = sym ? live[sym] : undefined;
  const move = last != null && s.entryPrice ? ((buy ? 1 : -1) * (last - s.entryPrice) * 100) / s.entryPrice : null;
  const risk = s.entryPrice != null && s.stopLoss != null ? Math.abs(s.entryPrice - s.stopLoss) : 0;
  const atEntry = risk < 1e-12;
  const hitRates = (stats?.byPair?.[s.pair] || stats?.overall)?.tp;
  const pending = requests.filter((r) => r.status === 'pending');
  const done = requests.filter((r) => r.status !== 'pending');

  async function copy() {
    const text = [`${buy ? 'BUY' : 'SELL'} ${s.pair}${s.timeframe ? ` (${tfLabel(s.timeframe)})` : ''}`, `Entry: ${fmt(s.entryPrice)}`, `SL: ${fmt(s.stopLoss)}`, ...tps.map((t, i) => `TP${i + 1}: ${fmt(t)}`)].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked */
    }
  }

  return (
    <article className="kx-card">
      <div className="kx-card-head">
        <Thumb s={s} />
        <div className="kx-card-name">
          <b className="kx-card-title">{s.pair}</b>
          <span className="kx-card-sub">
            <span className={`kx-dir ${buy ? 'is-buy' : 'is-sell'}`}>{buy ? 'Buy' : 'Sell'}</span>
            <span className="kx-free-tag">Free</span>
            {s.timeframe && <span>{tfLabel(s.timeframe)}</span>}
            <span>{ago(s.issuedAt)}</span>
          </span>
        </div>
        <span className="kx-price">
          <b>{last != null ? fmt(last) : fmt(s.entryPrice)}</b>
          {move != null ? <small className={move > 0 ? 'is-up' : move < 0 ? 'is-down' : ''}>{move > 0 ? '+' : ''}{move.toFixed(2)}%</small> : <small>entry</small>}
        </span>
      </div>

      <div className="kx-outcomes" role="table" aria-label={`${s.pair} targets`}>
        <div className="kx-outcomes-head" role="row"><span role="columnheader">Target</span><span role="columnheader">Price</span><span role="columnheader">Reward</span><span role="columnheader" title="How often past signals reached this target">Reached</span></div>
        {tps.map((t, i) => {
          const hit = (s.tpHit || 0) > i;
          const rr = risk && !atEntry ? Math.abs(t - s.entryPrice) / risk : null;
          const pct = hitRates?.[i];
          return (
            <div key={i} role="row" className={`kx-outcome-row ${hit ? 'is-hit' : ''}`}>
              <span role="cell" className="kx-o-name">TP{i + 1}{hit && <em> hit</em>}</span>
              <span role="cell" className="kx-o-price">{fmt(t)}</span>
              <span role="cell" className="kx-o-r">{rr ? `${rr.toFixed(1)}R` : '--'}</span>
              <span role="cell" className="kx-o-pct">
                {pct != null ? <><i style={{ width: `${pct}%` }} aria-hidden="true" />{pct}%</> : '--'}
              </span>
            </div>
          );
        })}
      </div>
      <div className="kx-levels">
        <span>Entry <b>{fmt(s.entryPrice)}</b></span>
        <span>Stop <b>{fmt(s.stopLoss)}</b>{atEntry && s.tpHit > 0 && <em> at entry</em>}</span>
        {s.confidence != null && <span>Score <b>{Math.round(s.confidence * 100)}%</b></span>}
      </div>

      {pending.map((r) => <PlaceTrade key={r.id} r={r} onDone={onTrade} />)}
      {done.map((r) => <TradeOutcome key={r.id} r={r} />)}
      {!requests.length && (
        accounts.length ? (
          <p className="kx-card-note">{accounts.some((a) => a.enabled) ? 'Not sent to your broker: it was published before you turned trading on, or your settings skip this market.' : 'Turn on trading for your broker to get a Place trade button on new signals.'}</p>
        ) : (
          <button type="button" className="kx-connect" onClick={goBrokers}>Connect a broker to trade this</button>
        )
      )}

      <div className="kx-card-foot">
        {s.setup ? <span className="kx-setup">{s.setup}</span> : <span />}
        <button type="button" className="kx-link" onClick={copy}>{copied ? 'Copied' : 'Copy levels'}</button>
      </div>
    </article>
  );
}

export default function SignalBoard({ t, query, goBrokers }) {
  const [list, setList] = useState(null);
  const [stats, setStats] = useState(null);
  const [tf, setTf] = useState('all');
  const [group, setGroup] = useState('all');
  const [kind, setKind] = useState('all');
  const c = useCodes();

  useEffect(() => {
    let alive = true;
    const load = () => api('/me/signals?status=open').then((d) => alive && setList(d.signals)).catch(() => alive && setList((l) => l || []));
    load();
    api('/me/target-stats').then((d) => alive && setStats(d)).catch(() => {});
    const timer = setInterval(load, 20000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  useLivePrices(list || []);

  const q = (query || '').trim().toLowerCase();
  const base = useMemo(() => (list || []).filter((s) => !q || s.pair.toLowerCase().includes(q) || (s.symbol || '').toLowerCase().includes(q)), [list, q]);
  const tfs = useMemo(() => [...new Set(base.map((s) => tfLabel(s.timeframe)).filter(Boolean))].sort((a, b) => TF_ORDER.indexOf(a) - TF_ORDER.indexOf(b)), [base]);
  const inTf = base.filter((s) => tf === 'all' || tfLabel(s.timeframe) === tf);
  const inKind = inTf.filter((s) => kind === 'all' || (kind === 'locked') === Boolean(s.locked));
  const shown = inKind.filter((s) => group === 'all' || groupOf(s) === group);
  const lockedCount = inTf.filter((s) => s.locked).length;
  const afterTrade = () => {
    t.reload();
    c.reload();
  };
  // Signals waiting for the subscriber's decision come first.
  const reqs = (s) => [...t.pending, ...t.history].filter((r) => r.signalId === s.id);
  shown.sort((a, b) => (reqs(b).some((r) => r.status === 'pending') - reqs(a).some((r) => r.status === 'pending')) || new Date(b.issuedAt) - new Date(a.issuedAt));

  const Chip = ({ on, onClick, children, count }) => (
    <button type="button" className={`kx-chip ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={onClick}>
      {children}{count != null && <span className="kx-chip-n">{count}</span>}
    </button>
  );

  return (
    <div className="kx-stack">
      {list && list.length > 0 && (
        <div className="kx-filters">
          <div className="kx-chips" role="group" aria-label="Timeframe">
            <Chip on={tf === 'all'} onClick={() => setTf('all')} count={base.length}>All</Chip>
            {tfs.map((x) => <Chip key={x} on={tf === x} onClick={() => setTf(x)} count={base.filter((s) => tfLabel(s.timeframe) === x).length}>{x}</Chip>)}
          </div>
          {lockedCount > 0 && (
            <div className="kx-chips" role="group" aria-label="Free or code-locked">
              <Chip on={kind === 'all'} onClick={() => setKind('all')}>Free + locked</Chip>
              <Chip on={kind === 'free'} onClick={() => setKind('free')} count={inTf.length - lockedCount}>Free</Chip>
              <Chip on={kind === 'locked'} onClick={() => setKind('locked')} count={lockedCount}>Code-locked {c.minRR}R+</Chip>
            </div>
          )}
          <div className="kx-chips" role="group" aria-label="Market">
            <Chip on={group === 'all'} onClick={() => setGroup('all')}>All markets</Chip>
            {GROUPS.map(([id, label]) => {
              const n = inKind.filter((s) => groupOf(s) === id).length;
              return n ? <Chip key={id} on={group === id} onClick={() => setGroup(id)} count={n}>{label}</Chip> : null;
            })}
          </div>
        </div>
      )}

      {lockedCount > 0 && t.connected.length > 0 && (
        <section className="kx-codebar" aria-labelledby="codebar-h">
          <div>
            <h2 id="codebar-h"><Icon name="key" size={18} /> Got a trade code?</h2>
            <p>High-reward signals ({c.minRR}R and up) are placed with your personal code from Telegram, Discord or the card below. It only works on your account.</p>
          </div>
          <CodeForm onDone={afterTrade} />
        </section>
      )}

      {!list ? (
        <div className="kx-grid">{[0, 1, 2].map((i) => <div key={i} className="kx-card is-skeleton" aria-hidden="true" />)}</div>
      ) : !shown.length ? (
        <div className="kx-empty">
          <b>{list.length ? 'Nothing matches these filters' : 'No open signals right now'}</b>
          <span>{list.length ? 'Clear the search or pick another filter.' : 'The scanner checks the markets every few minutes. New signals appear here, and in your Telegram or Discord, the moment they go out.'}</span>
        </div>
      ) : (
        <div className="kx-grid">
          {shown.map((s) =>
            s.locked ? (
              <LockedCard key={s.id} s={s} code={c.codes[s.id]} requests={reqs(s)} accounts={t.connected} goBrokers={goBrokers} onTrade={afterTrade} />
            ) : (
              <MarketCard key={s.id} s={s} stats={stats} requests={reqs(s)} accounts={t.connected} goBrokers={goBrokers} onTrade={t.reload} />
            ),
          )}
        </div>
      )}
      {stats && !stats.overall && list?.length > 0 && <p className="kx-fine">“Reached” shows how often past signals hit each target, once {stats.minSample} signals have closed.</p>}
    </div>
  );
}

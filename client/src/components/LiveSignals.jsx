// Subscriber view of open signals, in the Trade Desk card style: entry, stop, TP1–TP3,
// a progress track and the live price (public Deriv market data, nothing to set up).
import { useEffect, useState } from 'react';
import { connect, live, want, unwant, isOnline } from '../desk/core/deriv.js';
import { useBus } from '../desk/core/store.js';
import { Levels, Track } from '../desk/screens/Signals.jsx';
import { Pill } from '../desk/ui/kit.jsx';
import '../desk/desk.css';

/* Deriv symbol for a signal: desk signals carry it; API signals are mapped from the pair. */
export function derivSymbol(s) {
  if (s.symbol) return s.symbol;
  const m = /^([A-Z]{3})\/([A-Z]{3})$/.exec(s.pair || '');
  if (m) return `frx${m[1]}${m[2]}`;
  const c = /^([A-Z0-9]{2,6})\/(USDT?|EUR)$/.exec(s.pair || '');
  return c ? `cry${c[1]}${c[2] === 'USDT' ? 'USD' : c[2]}` : null;
}

let started = false;
/** Subscribe to live ticks for these signals while the component is on screen. */
export function useLivePrices(list) {
  useBus('tick', 'conn');
  const key = (list || []).map(derivSymbol).filter(Boolean).sort().join(',');
  useEffect(() => {
    if (!key) return undefined;
    if (!started) {
      started = true;
      connect().catch(() => {});
    }
    const syms = key.split(',');
    syms.forEach((s) => want(s, 'dash'));
    return () => syms.forEach((s) => unwant(s, 'dash'));
  }, [key]);
}

const decimals = (x) => {
  const s = String(x ?? '');
  return s.includes('.') ? s.split('.')[1].length : 0;
};
const ago = (t) => {
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
};
const isGold = (s) => /XAU/.test(s.pair || '') || /XAU/.test(s.symbol || '');

export function SignalCard({ s }) {
  const [copied, setCopied] = useState(false);
  const sym = derivSymbol(s);
  // Show prices at the precision they were sent with; fall back by size for anything noisy.
  let dp = Math.max(decimals(s.entryPrice), decimals(s.stopLoss), ...(s.targets || []).map(decimals));
  if (dp > 6) dp = Math.abs(s.entryPrice) >= 1000 ? 2 : Math.abs(s.entryPrice) >= 20 ? 3 : 5;
  const fmt = (_, v) => (v == null || !Number.isFinite(+v) ? '–' : (+v).toFixed(dp));
  const tps = s.targets?.length ? s.targets : [s.takeProfit].filter((x) => x != null);
  const dir = s.direction === 'buy' ? 1 : -1;
  const last = sym ? live[sym] : undefined;
  const move = last != null && s.entryPrice ? (dir * (last - s.entryPrice) * 100) / s.entryPrice : null;
  const hit = [0, 1, 2].map((i) => (s.tpHit || 0) > i);
  const stopAtEntry = s.stopLoss != null && s.entryPrice != null && Math.abs(s.stopLoss - s.entryPrice) < 1e-12;
  const status = s.tpHit >= 3 ? 'TP3 hit, riding the trend' : s.tpHit === 2 ? 'TP2 hit, running' : s.tpHit === 1 ? (stopAtEntry ? 'TP1 hit, stop moved to entry' : 'TP1 hit, running') : 'Running';
  const levelsOk = s.entryPrice != null && s.stopLoss != null && tps.length > 0;

  async function copy() {
    const text = [`${s.signal.toUpperCase()} ${s.pair}${s.timeframe ? ` (${s.timeframe})` : ''}`, `Entry: ${fmt(0, s.entryPrice)}`, `SL: ${fmt(0, s.stopLoss)}`, ...tps.map((t, i) => `TP${i + 1}: ${fmt(0, t)}`)].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked: levels are on screen */
    }
  }

  return (
    <article className="panel dk-sig">
      <div className="dk-sig-top" style={{ cursor: 'default' }}>
        <Pill tone={dir > 0 ? 'buy' : 'sell'}>{dir > 0 ? 'BUY' : 'SELL'}</Pill>
        <span className="dk-grow">
          <b>{s.pair}</b>
          <small>{[s.timeframe, s.confidence != null && `score ${Math.round(s.confidence * 100)}%`, ago(s.issuedAt)].filter(Boolean).join(', ')}</small>
        </span>
        <span className="dk-num">
          <b>{last != null ? fmt(0, last) : isOnline() ? '…' : ''}</b>
          {move != null && <small className={move > 0 ? 'up' : move < 0 ? 'down' : ''}>{move > 0 ? '+' : ''}{move.toFixed(2)}%</small>}
        </span>
      </div>
      {levelsOk && <Track entry={s.entryPrice} sl0={s.stopLoss} tps={tps} last={last} />}
      {levelsOk ? <Levels sym={sym} entry={s.entryPrice} sl={s.stopLoss} tps={tps} hit={hit} fmt={fmt} /> : <p className="muted dk-small">Levels for this signal are in your Telegram or Discord message.</p>}
      <div className="dk-sig-status">
        <span>{status}</span>
        <button type="button" className="link-btn" onClick={copy} style={{ minHeight: 32, padding: 0 }}>{copied ? 'Copied' : 'Copy levels'}</button>
      </div>
      {s.setup && <p className="muted dk-small">{s.setup}</p>}
    </article>
  );
}

/** Open signals as cards, gold first in its own section. */
export function SignalCards({ list, limit }) {
  useLivePrices(list);
  const shown = limit ? list.slice(0, limit) : list;
  const gold = shown.filter(isGold);
  const rest = shown.filter((s) => !isGold(s));
  return (
    <div className="dk-screen">
      {gold.length > 0 && (
        <div className="dk-goldsec">
          <h3 className="dk-sec-h is-gold">Gold</h3>
          <div className="dk-sig-grid">{gold.map((s) => <SignalCard key={s.id} s={s} />)}</div>
        </div>
      )}
      {rest.length > 0 && (
        <>
          {gold.length > 0 && <h3 className="dk-sec-h">Other markets</h3>}
          <div className="dk-sig-grid">{rest.map((s) => <SignalCard key={s.id} s={s} />)}</div>
        </>
      )}
    </div>
  );
}

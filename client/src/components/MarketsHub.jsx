// Markets & news for subscribers: live rates, a TradingView chart, trending investments, NYT / Finnhub
// headlines and trending posts on X. Admins choose the sources and paste the API keys in the admin
// console; keys stay on the server, so this page only ever reads finished data from /api/feed.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { live } from '../desk/core/deriv.js';
import { useLivePrices } from './LiveSignals.jsx';
import TradingViewWidget from './TradingView.jsx';
import Icon from './Icon.jsx';
import { Spinner } from './ui.jsx';

let configPromise = null;
function useFeedConfig() {
  const [cfg, setCfg] = useState(null);
  useEffect(() => {
    configPromise ||= api('/feed/config').catch((e) => {
      configPromise = null;
      throw e;
    });
    let on = true;
    configPromise.then((c) => on && setCfg(c)).catch(() => on && setCfg({ error: true }));
    return () => {
      on = false;
    };
  }, []);
  return cfg;
}

function usePoll(path, ms, enabled = true) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let on = true;
    const load = () => api(path).then((d) => on && setData(d)).catch(() => on && setData((x) => x || { failed: true }));
    load();
    const t = setInterval(load, ms);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [path, ms, enabled]);
  return data;
}

const derivSym = (pair) => {
  const m = /^([A-Z]{3})\/([A-Z]{3})$/.exec(pair);
  if (m && /^(BTC|ETH|LTC|XRP|SOL|BNB|DOG)$/.test(m[1])) return `cry${m[1]}${m[2]}`;
  return m ? `frx${m[1]}${m[2]}` : null;
};
const fmt = (n, ref) => {
  if (n == null || Number.isNaN(n)) return '—';
  const d = ref >= 1000 ? 2 : ref >= 20 ? 3 : 5;
  return Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
};
const ago = (t) => {
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
};

/**
 * Rates for the admin's symbol list. Deriv: free live ticks in the browser, change measured from the
 * first price this session. Twelve Data: server quotes (with day change) every 20 seconds.
 */
function useRates(cfg) {
  const symbols = cfg?.rates?.symbols || [];
  const deriv = cfg?.rates?.provider === 'deriv';
  const list = useMemo(() => (deriv ? symbols.map((p) => ({ pair: p, symbol: derivSym(p) })).filter((x) => x.symbol) : []), [deriv, symbols.join()]);
  useLivePrices(list);
  const first = useRef({});
  const prev = useRef({});
  const quotes = usePoll('/feed/quotes', 20000, Boolean(cfg && !deriv && !cfg.error));
  if (!cfg || cfg.error) return [];
  if (!deriv) return (quotes?.items || []).map((q) => ({ name: q.symbol, price: q.price, changePct: q.changePct, dir: q.change > 0 ? 1 : q.change < 0 ? -1 : 0 }));
  return list.map(({ pair, symbol }) => {
    const p = typeof live[symbol] === "number" ? live[symbol] : undefined;
    if (p != null && first.current[symbol] == null) first.current[symbol] = p;
    const dir = p != null && prev.current[symbol] != null ? Math.sign(p - prev.current[symbol]) : 0;
    if (p != null) prev.current[symbol] = p;
    const f = first.current[symbol];
    return { name: pair, price: p, changePct: p != null && f ? ((p - f) / f) * 100 : null, dir };
  });
}

/** Scrolling strip of rates under the dashboard tabs. */
export function RatesTicker() {
  const cfg = useFeedConfig();
  const rates = useRates(cfg);
  if (!rates.length) return null;
  const row = rates.map((r) => (
    <span key={r.name} className="kx-tick">
      <b>{r.name}</b>
      <span className="mono">{fmt(r.price, r.price)}</span>
      {r.changePct != null && <em className={r.changePct > 0 ? 'is-up' : r.changePct < 0 ? 'is-down' : ''}>{r.changePct > 0 ? '▲' : r.changePct < 0 ? '▼' : '•'} {Math.abs(r.changePct).toFixed(2)}%</em>}
    </span>
  ));
  return (
    <div className="kx-ticker" aria-label="Live rates">
      <div className="kx-ticker-track">
        {row}
        <span aria-hidden="true" className="kx-ticker-dup">{row}</span>
      </div>
    </div>
  );
}

function RatesGrid({ cfg }) {
  const rates = useRates(cfg);
  return (
    <section className="mk-sec" aria-labelledby="mk-rates">
      <div className="mk-head">
        <h2 id="mk-rates">Live rates</h2>
        <span className="mk-src">{cfg.rates.provider === 'deriv' ? 'Streaming from Deriv · change since you opened this page' : 'Updates every 20s · Twelve Data · change today'}</span>
      </div>
      <div className="mk-rates">
        {rates.map((r) => (
          <div key={r.name} className={`mk-rate ${r.dir > 0 ? 'flash-up' : r.dir < 0 ? 'flash-down' : ''}`}>
            <span className="mk-rate-name">{r.name}</span>
            <span className="mk-rate-px mono">{r.price == null ? <span className="mk-skel" /> : fmt(r.price, r.price)}</span>
            <span className={`mk-rate-chg ${r.changePct > 0 ? 'is-up' : r.changePct < 0 ? 'is-down' : ''}`}>
              {r.changePct == null ? (cfg.rates.provider === 'deriv' ? 'live' : '—') : `${r.changePct > 0 ? '+' : ''}${r.changePct.toFixed(2)}%`}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function ChartBox({ cfg, theme }) {
  const syms = cfg.charts.symbols?.length ? cfg.charts.symbols : ['FX:EURUSD'];
  const [sym, setSym] = useState(syms[0]);
  if (cfg.charts.provider === 'off') return null;
  return (
    <section className="mk-sec mk-chart" aria-labelledby="mk-chart">
      <div className="mk-head">
        <h2 id="mk-chart">Chart</h2>
        <div className="mk-tabs" role="tablist">
          {syms.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={s === sym} className={s === sym ? 'is-on' : ''} onClick={() => setSym(s)}>
              {s.split(':').pop()}
            </button>
          ))}
        </div>
      </div>
      <TradingViewWidget
        widget="advanced-chart"
        height={420}
        title={`${sym} chart`}
        config={{ symbol: sym, interval: cfg.charts.interval || '60', theme: theme === 'light' ? 'light' : 'dark', style: '1', locale: 'en', autosize: true, hide_side_toolbar: true, allow_symbol_change: true, save_image: false, backgroundColor: theme === 'light' ? '#ffffff' : '#0f1b2d' }}
      />
    </section>
  );
}

function Investments({ cfg, theme }) {
  const p = cfg.investments.provider;
  const data = usePoll('/feed/investments', 60000, p === 'twelvedata' || p === 'finnhub');
  if (p === 'off') return null;
  return (
    <section className="mk-sec mk-inv" aria-labelledby="mk-inv">
      <div className="mk-head">
        <h2 id="mk-inv">Trending investments</h2>
        <span className="mk-src">{p === 'tradingview' ? 'US movers today' : `Your watchlist · ${p === 'finnhub' ? 'Finnhub' : 'Twelve Data'}`}</span>
      </div>
      {p === 'tradingview' ? (
        <TradingViewWidget widget="hotlists" height={420} title="Top US movers" config={{ colorTheme: theme === 'light' ? 'light' : 'dark', dateRange: '1D', exchange: 'US', showChart: true, locale: 'en', isTransparent: true, showSymbolLogo: true, width: '100%', height: '100%' }} />
      ) : !data ? (
        <Spinner label="Loading" />
      ) : (
        <ul className="mk-inv-list">
          {(data.items || []).map((q) => (
            <li key={q.symbol}>
              <span className="mk-inv-sym">{q.symbol}</span>
              <span className="mk-inv-name">{q.name || ''}</span>
              <span className="mono">{q.price?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              <span className={`mk-pill ${q.changePct > 0 ? 'is-up' : q.changePct < 0 ? 'is-down' : ''}`}>{q.changePct > 0 ? '+' : ''}{q.changePct?.toFixed(2)}%</span>
            </li>
          ))}
          {data.error && <li className="muted small">{data.error}</li>}
        </ul>
      )}
    </section>
  );
}

function News({ cfg }) {
  const any = cfg.news.nyt || cfg.news.finnhub;
  const data = usePoll('/feed/news', 5 * 60000, any);
  const [src, setSrc] = useState('all');
  if (!any) {
    return (
      <section className="mk-sec mk-news" aria-labelledby="mk-news">
        <div className="mk-head"><h2 id="mk-news">Trending financial news</h2></div>
        <div className="mk-empty"><Icon name="chat" size={22} /> Headlines show up here once the team connects a news source.</div>
      </section>
    );
  }
  const items = [...(src !== 'finnhub' ? data?.nyt?.items || [] : []), ...(src !== 'nyt' ? data?.finnhub?.items || [] : [])].sort((a, b) => new Date(b.at) - new Date(a.at));
  const [lead, ...rest] = items;
  return (
    <section className="mk-sec mk-news" aria-labelledby="mk-news">
      <div className="mk-head">
        <h2 id="mk-news">Trending financial news</h2>
        {cfg.news.nyt && cfg.news.finnhub && (
          <div className="mk-tabs" role="tablist">
            {[['all', 'All'], ['nyt', 'NYT'], ['finnhub', 'Markets wire']].map(([id, l]) => (
              <button key={id} type="button" role="tab" aria-selected={src === id} className={src === id ? 'is-on' : ''} onClick={() => setSrc(id)}>{l}</button>
            ))}
          </div>
        )}
      </div>
      {!data ? <Spinner label="Loading headlines" /> : !items.length ? <div className="mk-empty">No headlines right now. Check back soon.</div> : (
        <>
          {lead && (
            <a className="mk-lead" href={lead.url} target="_blank" rel="noopener noreferrer">
              {lead.image && <img src={lead.image} alt="" loading="lazy" />}
              <div>
                <span className="mk-tag">{lead.source}{lead.section ? ` · ${lead.section}` : ''}</span>
                <h3>{lead.title}</h3>
                {lead.summary && <p>{lead.summary}</p>}
                <small>{lead.by ? `${lead.by} · ` : ''}{ago(lead.at)} ago</small>
              </div>
            </a>
          )}
          <ul className="mk-news-list">
            {rest.slice(0, 12).map((n) => (
              <li key={n.url}>
                <a href={n.url} target="_blank" rel="noopener noreferrer">
                  {n.image ? <img src={n.image} alt="" loading="lazy" /> : <span className="mk-news-ph" aria-hidden="true">{n.source?.[0]}</span>}
                  <span>
                    <span className="mk-tag">{n.source}{n.section ? ` · ${n.section}` : ''} · {ago(n.at)}</span>
                    <b>{n.title}</b>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      {cfg.news.nyt && (
        <a className="mk-credit" href="https://developer.nytimes.com" target="_blank" rel="noopener noreferrer">
          Data provided by The New York Times
        </a>
      )}
    </section>
  );
}

function Social({ cfg }) {
  const data = usePoll('/feed/social', 5 * 60000, cfg.news.x);
  if (!cfg.news.x) return null;
  const items = data?.x?.items || [];
  return (
    <section className="mk-sec mk-x" aria-labelledby="mk-x">
      <div className="mk-head">
        <h2 id="mk-x">Trending on X</h2>
        <span className="mk-src">Most engagement · last 7 days</span>
      </div>
      {!data ? <Spinner label="Loading posts" /> : !items.length ? <div className="mk-empty">{data.x?.error || 'Nothing trending yet.'}</div> : (
        <ul className="mk-x-list">
          {items.slice(0, 10).map((p) => (
            <li key={p.id}>
              <a href={p.url} target="_blank" rel="noopener noreferrer">
                <span className="mk-x-who">
                  {p.author?.avatar ? <img src={p.author.avatar} alt="" width="32" height="32" /> : <span className="mk-x-av" aria-hidden="true">{p.author?.name?.[0]}</span>}
                  <span><b>{p.author?.name}{p.author?.verified && <Icon name="checkCircle" size={14} />}</b><small>@{p.author?.handle} · {ago(p.at)}</small></span>
                </span>
                <span className="mk-x-text">{p.text}</span>
                <span className="mk-x-stats"><span>♥ {p.likes?.toLocaleString()}</span><span>↻ {p.reposts?.toLocaleString()}</span><span>💬 {p.replies?.toLocaleString()}</span></span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function MarketsHub({ theme = 'light' }) {
  const cfg = useFeedConfig();
  if (!cfg) return <div className="panel empty"><Spinner label="Loading markets" /></div>;
  if (cfg.error) return <div className="panel empty">Markets couldn't load. Refresh to try again.</div>;
  return (
    <div className="mk">
      <RatesGrid cfg={cfg} />
      <div className="mk-two">
        <ChartBox cfg={cfg} theme={theme} />
        <Investments cfg={cfg} theme={theme} />
      </div>
      <div className="mk-two is-news">
        <News cfg={cfg} />
        <Social cfg={cfg} />
      </div>
      <p className="kx-fine">Prices can lag the market. Headlines link to their publishers.</p>
    </div>
  );
}

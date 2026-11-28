import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { ALL_PAIRS, PAIR_GROUPS } from '../content.js';
import Icon from '../components/Icon.jsx';
import PairCard from '../components/PairCard.jsx';
import SiteLayout from '../components/SiteLayout.jsx';
import TradingViewWidget from '../components/TradingView.jsx';

const FILTERS = ['All', ...PAIR_GROUPS.map((g) => g.name)];
const INTERVALS = [
  { id: '15', label: '15m' },
  { id: '60', label: '1H' },
  { id: '240', label: '4H' },
  { id: 'D', label: '1D' },
];

export default function Markets() {
  const [record, setRecord] = useState(null);
  const [filter, setFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [featured, setFeatured] = useState(ALL_PAIRS[0]);
  const [interval, setIntervalId] = useState('60');
  const featuredRef = useRef(null);

  useEffect(() => {
    api('/public/track-record').then(setRecord).catch(() => setRecord(null));
  }, []);

  const stats = useMemo(() => Object.fromEntries((record?.byPair || []).map((p) => [p.pair, p])), [record]);

  // Most-signalled pairs from the real track record; falls back to the majors before any signal closes.
  const trending = useMemo(() => {
    const ranked = (record?.byPair || [])
      .filter((p) => ALL_PAIRS.some((a) => a.pair === p.pair))
      .slice(0, 6)
      .map((p) => ({ ...ALL_PAIRS.find((a) => a.pair === p.pair), stats: p }));
    return ranked.length ? ranked : ALL_PAIRS.slice(0, 6).map((p) => ({ ...p, stats: null }));
  }, [record]);
  const hasRanking = Boolean(record?.byPair?.length);

  const q = query.trim().toLowerCase().replace(/[/\s]/g, '');
  const shown = ALL_PAIRS.filter(
    (p) => (filter === 'All' || p.group === filter) && (!q || `${p.pair.replace('/', '')} ${p.name}`.toLowerCase().replace(/\s/g, '').includes(q)),
  );

  function open(pair) {
    setFeatured(pair);
    featuredRef.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }

  const fStats = stats[featured.pair];
  const fDecided = fStats ? fStats.wins + fStats.losses : 0;

  return (
    <SiteLayout>
      <section className="page-hero page-hero-compact">
        <div className="container">
          <h1>Markets</h1>
          <p className="page-intro">Live prices for every pair the scanner watches, and how its signals on each pair have turned out.</p>
        </div>
      </section>

      <div className="filter-bar" role="region" aria-label="Filter pairs">
        <div className="container filter-bar-inner">
          <div className="filter-chips" role="tablist" aria-label="Pair group">
            {FILTERS.map((f) => (
              <button key={f} type="button" role="tab" aria-selected={filter === f} className={`chip ${filter === f ? 'is-active' : ''}`} onClick={() => setFilter(f)}>
                {f}
              </button>
            ))}
          </div>
          <label className="search">
            <span className="sr-only">Search pairs</span>
            <Icon name="search" size={18} />
            <input type="search" placeholder="Search pairs, e.g. EUR or gold" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
        </div>
      </div>

      <section className="section section-tight" aria-labelledby="featured-h" ref={featuredRef}>
        <div className="container market-top">
          <div className="panel featured">
            <div className="featured-head">
              <div>
                <h2 id="featured-h" className="featured-code">{featured.pair}</h2>
                <p className="muted small">{featured.name}</p>
              </div>
              <div className="featured-stats">
                <div>
                  <span className="muted tiny">Win rate</span>
                  <strong>{fDecided ? `${fStats.winRate}%` : '—'}</strong>
                </div>
                <div>
                  <span className="muted tiny">Closed signals</span>
                  <strong>{fStats ? fStats.closed : 0}</strong>
                </div>
              </div>
            </div>
            <div className="featured-toolbar">
              <div className="seg" role="tablist" aria-label="Chart timeframe">
                {INTERVALS.map((i) => (
                  <button key={i.id} type="button" role="tab" aria-selected={interval === i.id} className={interval === i.id ? 'is-active' : ''} onClick={() => setIntervalId(i.id)}>
                    {i.label}
                  </button>
                ))}
              </div>
              <Link to="/track-record" className="small">How signals are counted</Link>
            </div>
            <TradingViewWidget
              widget="advanced-chart"
              height={460}
              title={`${featured.pair} live chart`}
              config={{
                autosize: true,
                symbol: featured.tv,
                interval,
                timezone: 'Etc/UTC',
                theme: 'dark',
                style: '1',
                locale: 'en',
                hide_side_toolbar: true,
                hide_top_toolbar: true,
                allow_symbol_change: false,
                save_image: false,
                backgroundColor: 'rgba(16, 27, 46, 1)',
                gridColor: 'rgba(34, 49, 74, 0.6)',
                support_host: 'https://www.tradingview.com',
              }}
            />
          </div>

          <aside className="panel trending" aria-labelledby="trending-h">
            <h2 id="trending-h">{hasRanking ? 'Most signalled' : 'Popular pairs'}</h2>
            <p className="muted tiny">{hasRanking ? 'Ranked by closed signals' : 'Rankings appear once signals close'}</p>
            <ol className="trending-list">
              {trending.map((p, i) => (
                <li key={p.pair}>
                  <button type="button" className={featured.pair === p.pair ? 'is-active' : ''} onClick={() => open(p)} aria-pressed={featured.pair === p.pair}>
                    <span className="trend-rank">{i + 1}</span>
                    <span className="trend-pair">
                      <strong>{p.pair}</strong>
                      <span className="muted tiny">{p.group}</span>
                    </span>
                    <span className="trend-rate">
                      {p.stats && p.stats.winRate !== null ? (
                        <>
                          <strong>{p.stats.winRate}%</strong>
                          <span className="muted tiny">{p.stats.closed} closed</span>
                        </>
                      ) : (
                        <span className="muted tiny">Open chart</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      </section>

      <section className="section section-tight" aria-labelledby="all-h">
        <div className="container">
          <div className="grid-head">
            <h2 id="all-h">{filter === 'All' ? 'All pairs' : filter}</h2>
            <span className="muted small">{shown.length} pair{shown.length === 1 ? '' : 's'}</span>
          </div>
          {shown.length === 0 ? (
            <div className="panel empty-state">
              <h2>No pairs match "{query}"</h2>
              <p className="muted">Try a currency code like EUR or JPY, or clear the search.</p>
              <button type="button" className="btn btn-secondary" onClick={() => { setQuery(''); setFilter('All'); }}>Show all pairs</button>
            </div>
          ) : (
            <div className="pair-grid">
              {shown.map((p) => (
                <PairCard key={p.pair} pair={p} stats={stats[p.pair]} onOpen={open} active={featured.pair === p.pair} />
              ))}
            </div>
          )}
          <p className="tv-credit" style={{ textAlign: 'left', marginTop: 20 }}>
            <a href="https://www.tradingview.com/" rel="noopener nofollow" target="_blank">Live prices and charts by TradingView</a>
          </p>
        </div>
      </section>
    </SiteLayout>
  );
}

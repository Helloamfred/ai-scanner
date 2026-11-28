import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { METHODOLOGY } from '../content.js';
import SiteLayout from '../components/SiteLayout.jsx';
import { Spinner } from '../components/ui.jsx';

const WINDOWS = [
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: '365d', label: '12 months' },
  { id: 'all', label: 'All time' },
];

const fmtMonth = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' });
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

function MonthlyChart({ months }) {
  if (!months.length) return null;
  return (
    <figure className="panel chart-card" style={{ margin: 0 }}>
      <figcaption className="chart-title">Win rate by month</figcaption>
      <div className="bars" role="img" aria-label="Win rate by month, as a bar chart. The same numbers are in the table below.">
        {months.map((m) => (
          <div key={m.month} className="bar-col" tabIndex={0} aria-label={`${fmtMonth(m.month)}: ${m.winRate}% from ${m.wins + m.losses} signals`}>
            <span className="bar-tip" role="tooltip">
              <strong>{m.winRate}%</strong> {m.wins}W / {m.losses}L
            </span>
            <span className="bar-track">
              <span className="bar" style={{ height: `${Math.max(m.winRate, 2)}%` }} />
            </span>
            <span className="bar-label">{fmtMonth(m.month)}</span>
          </div>
        ))}
      </div>
      <div className="chart-axis-note muted tiny">0–100%. Hover or focus a bar for the numbers.</div>
      <table className="sr-only">
        <caption>Win rate by month</caption>
        <thead><tr><th>Month</th><th>Win rate</th><th>Wins</th><th>Losses</th></tr></thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month}><td>{fmtMonth(m.month)}</td><td>{m.winRate}%</td><td>{m.wins}</td><td>{m.losses}</td></tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export default function TrackRecord() {
  const [windowId, setWindowId] = useState('all');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setData(null);
    api(`/public/track-record?window=${windowId}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [windowId]);

  const s = data?.summary;
  const decided = s ? s.wins + s.losses : 0;

  return (
    <SiteLayout>
      <section className="page-hero">
        <div className="container">
          <h1>Track record</h1>
          <p className="page-intro">
            Every signal the scanner closes is counted here, wins and losses alike. These numbers come straight from the signal log and update
            on their own. Nobody types them in.
          </p>
        </div>
      </section>

      <section className="section section-tight">
        <div className="container stack" style={{ gap: 28 }}>
          <div className="chart-tabs" role="tablist" aria-label="Time period">
            {WINDOWS.map((w) => (
              <button key={w.id} type="button" role="tab" aria-selected={windowId === w.id} className={`chip ${windowId === w.id ? 'is-active' : ''}`} onClick={() => setWindowId(w.id)}>
                {w.label}
              </button>
            ))}
          </div>

          {error && <p className="muted">{error}</p>}
          {!data && !error && <Spinner label="Loading the track record" />}

          {data && decided === 0 && (
            <div className="panel empty-state">
              <h2>No closed signals {windowId === 'all' ? 'yet' : 'in this period'}</h2>
              <p className="muted">
                The track record fills in as signals hit their target or stop. {s.open > 0 ? `${s.open} signal${s.open === 1 ? ' is' : 's are'} open right now.` : ''}{' '}
                Check back soon. Every result will show up here, good or bad.
              </p>
            </div>
          )}

          {data && decided > 0 && (
            <>
              <div className="stats">
                <div className="stat stat-hero">
                  <span className="stat-label">Win rate</span>
                  <span className="stat-value">{s.winRate}%</span>
                  <span className="muted small">{s.wins} wins and {s.losses} losses</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Signals closed</span>
                  <span className="stat-value">{s.closed}</span>
                  <span className="muted small">{s.expired} expired or breakeven, not counted in win rate</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Net pips</span>
                  <span className={`stat-value ${s.netPips >= 0 ? 'is-up' : 'is-down'}`}>{s.netPips > 0 ? '+' : ''}{s.netPips}</span>
                  <span className="muted small">Sum of reported results</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Open now</span>
                  <span className="stat-value">{s.open}</span>
                  <span className="muted small">Tracked since {fmtDate(s.firstSignalAt)}</span>
                </div>
              </div>
              {decided < 30 && (
                <p className="note-small">
                  Based on {decided} decided signal{decided === 1 ? '' : 's'}. Small samples swing a lot, so give this number more weight as it grows.
                </p>
              )}

              <MonthlyChart months={data.monthly} />

              <div className="two-col">
                <section className="panel table-card" aria-labelledby="bypair-h">
                  <h2 id="bypair-h" className="table-card-title">By pair</h2>
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th scope="col">Pair</th><th scope="col">Wins</th><th scope="col">Losses</th><th scope="col">Win rate</th></tr></thead>
                      <tbody>
                        {data.byPair.map((p) => (
                          <tr key={p.pair}>
                            <td className="strong">{p.pair}</td>
                            <td>{p.wins}</td>
                            <td>{p.losses}</td>
                            <td>{p.winRate === null ? '—' : `${p.winRate}%`}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="panel table-card" aria-labelledby="recent-h">
                  <h2 id="recent-h" className="table-card-title">Recently closed</h2>
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th scope="col">Pair</th><th scope="col">Signal</th><th scope="col">Result</th><th scope="col">Closed</th></tr></thead>
                      <tbody>
                        {data.recent.map((r) => (
                          <tr key={r.id}>
                            <td className="strong">{r.pair}{r.timeframe ? <span className="muted tiny"> {r.timeframe}</span> : null}</td>
                            <td><span className={`signal ${r.direction === 'buy' ? 'is-up' : 'is-down'}`}>{r.signal}</span></td>
                            <td>
                              <span className={`result result-${r.status}`}>{r.status === 'win' ? 'Win' : r.status === 'loss' ? 'Loss' : r.status === 'breakeven' ? 'Breakeven' : 'Expired'}</span>
                              {r.resultPips !== null && <span className="muted tiny"> {r.resultPips > 0 ? '+' : ''}{r.resultPips} pips</span>}
                            </td>
                            <td className="muted">{fmtDate(r.resolvedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="section" aria-labelledby="method-h">
        <div className="container">
          <div className="section-head">
            <h2 id="method-h">How we count</h2>
          </div>
          <ul className="method-list">
            {METHODOLOGY.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          <p className="muted small" style={{ marginTop: 24, maxWidth: '70ch' }}>
            Open signals are only shown to subscribers, and only appear here once they close. Past results don't guarantee future results.{' '}
            <Link to="/signup">Create an account</Link> to see open signals.
          </p>
        </div>
      </section>
    </SiteLayout>
  );
}

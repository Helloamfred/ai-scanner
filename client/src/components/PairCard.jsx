import TradingViewWidget, { TV_THEME } from './TradingView.jsx';

/** One pair: live mini chart + the scanner's own record on it. */
export default function PairCard({ pair, stats, onOpen, active = false }) {
  const decided = stats ? stats.wins + stats.losses : 0;
  return (
    <article className={`pair-card ${active ? 'is-active' : ''}`}>
      <header className="pair-card-head">
        <div>
          <h3 className="pair-card-code">{pair.pair}</h3>
          <p className="pair-card-name">{pair.name}</p>
        </div>
        <span className="pill pair-card-tag">{pair.tag || pair.group}</span>
      </header>

      <div className="pair-card-chart">
        <TradingViewWidget
          widget="mini-symbol-overview"
          lazy
          credit={false}
          height={130}
          title={`${pair.pair} live price`}
          config={{ ...TV_THEME, symbol: pair.tv, width: '100%', height: '100%', dateRange: '1D', autosize: true, chartOnly: false, noTimeScale: true }}
        />
      </div>

      <div className="pair-card-record">
        {decided > 0 ? (
          <>
            <div className="pair-card-rate">
              <span className="pair-card-pct">{stats.winRate}%</span>
              <span className="muted tiny">win rate</span>
            </div>
            <div className="rate-bar" aria-hidden="true">
              <span className="rate-bar-win" style={{ width: `${stats.winRate}%` }} />
            </div>
            <p className="muted tiny">
              {stats.wins} wins, {stats.losses} losses
            </p>
          </>
        ) : (
          <p className="muted small pair-card-new">No closed signals yet</p>
        )}
      </div>

      {onOpen && (
        <button type="button" className="btn btn-secondary btn-sm btn-block" onClick={() => onOpen(pair)} aria-pressed={active}>
          {active ? 'Showing in chart' : 'Open chart'}
        </button>
      )}
    </article>
  );
}

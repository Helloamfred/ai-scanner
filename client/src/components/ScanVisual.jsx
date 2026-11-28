import { useMemo } from 'react';

// Illustration only: a field of candles that a scan beam sweeps across, flagging a few setups.
// It doesn't show real market data.

function makeCandles(count, seed) {
  let s = seed;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const out = [];
  let price = 50;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = Math.min(88, Math.max(12, open + (rand() - 0.48) * 12));
    const high = Math.max(open, close) + rand() * 5;
    const low = Math.min(open, close) - rand() * 5;
    out.push({ open, close, high, low });
    price = close;
  }
  return out;
}

const W = 560;
const H = 320;
const PAD = 24;
const COUNT = 30;
const DURATION = 7; // seconds per sweep
const FLAGGED = [6, 15, 24];

export default function ScanVisual({ compact = false }) {
  const candles = useMemo(() => makeCandles(COUNT, 20261114), []);
  const step = (W - PAD * 2) / COUNT;
  // Fit the candles to the full height so the chart reads at any size.
  const lo = Math.min(...candles.map((c) => c.low));
  const hi = Math.max(...candles.map((c) => c.high));
  const top = PAD + 28; // leave room for the flag markers
  const y = (v) => top + ((hi - v) / (hi - lo)) * (H - top - PAD);

  return (
    <div className={`scan-visual ${compact ? 'is-compact' : ''}`} aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="beam" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#F2B33D" stopOpacity="0" />
            <stop offset="0.85" stopColor="#F2B33D" stopOpacity="0.16" />
            <stop offset="1" stopColor="#F2B33D" stopOpacity="0.55" />
          </linearGradient>
        </defs>

        {[0.2, 0.4, 0.6, 0.8].map((f) => (
          <line key={f} x1={PAD} x2={W - PAD} y1={PAD + f * (H - PAD * 2)} y2={PAD + f * (H - PAD * 2)} className="sv-grid" />
        ))}

        {candles.map((c, i) => {
          const cx = PAD + step * i + step / 2;
          const up = c.close >= c.open;
          const bodyTop = y(Math.max(c.open, c.close));
          const bodyBottom = y(Math.min(c.open, c.close));
          return (
            <g key={i} className={up ? 'sv-up' : 'sv-down'}>
              <line x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} className="sv-wick" />
              <rect x={cx - step * 0.28} y={bodyTop} width={step * 0.56} height={Math.max(2, bodyBottom - bodyTop)} rx="1.5" />
            </g>
          );
        })}

        {FLAGGED.map((i) => {
          const c = candles[i];
          const cx = PAD + step * i + step / 2;
          const boxTop = y(c.high) - 10;
          const boxBottom = y(c.low) + 10;
          const delay = ((cx / W) * DURATION).toFixed(2);
          return (
            <g key={`f${i}`} className="sv-flag" style={{ animationDelay: `${delay}s`, animationDuration: `${DURATION}s` }}>
              <rect x={cx - step * 0.9} y={boxTop} width={step * 1.8} height={boxBottom - boxTop} rx="6" />
              <circle cx={cx} cy={boxTop - 10} r="3.5" />
            </g>
          );
        })}

        <g className="sv-beam" style={{ animationDuration: `${DURATION}s` }}>
          <rect x={-90} y={0} width={90} height={H} fill="url(#beam)" />
          <line x1={0} x2={0} y1={0} y2={H} className="sv-beam-line" />
        </g>
      </svg>
    </div>
  );
}

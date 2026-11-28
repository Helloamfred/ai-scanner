import { query } from '../db.js';
import { HttpError } from '../lib/util.js';
import { isPremiumRR, rewardRatio } from './tradecodes.js';

const num = (v) => (v === null || v === undefined ? null : Number(v));

function normalizePair(pair) {
  const p = String(pair || '').trim().toUpperCase().replace(/[\s_-]/g, '');
  if (/^[A-Z0-9]{2,10}\/[A-Z0-9]{2,10}$/.test(p)) return p;
  if (/^[A-Z]{6}$/.test(p)) return `${p.slice(0, 3)}/${p.slice(3)}`; // EURUSD → EUR/USD
  if (/^[A-Z0-9]{3,10}USDT$/.test(p)) return `${p.slice(0, -4)}/USDT`; // BTCUSDT → BTC/USDT
  return null;
}

const optionalNumber = (v, name) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, 'INVALID_SIGNAL', `${name} must be a number.`);
  return n;
};

// Desk signals also cover Deriv's synthetic indices ("Volatility 75 Index"), which aren't currency pairs.
function marketName(name) {
  const t = String(name || '').trim().replace(/\s+/g, ' ');
  return /^[A-Za-z0-9][A-Za-z0-9 ./()+-]{1,39}$/.test(t) ? t : null;
}

/** Called by the desk (or your own pipeline, through the admin API) every time it issues a signal. */
export async function createSignal(input) {
  const symbol = input.symbol ? String(input.symbol).trim().slice(0, 40) : null;
  const pair = normalizePair(input.pair) || (symbol ? marketName(input.pair) : null);
  if (!pair) throw new HttpError(400, 'INVALID_SIGNAL', 'pair must look like EUR/USD, EURUSD or BTCUSDT.');
  const direction = String(input.direction || '').toLowerCase();
  if (!['buy', 'sell'].includes(direction)) throw new HttpError(400, 'INVALID_SIGNAL', 'direction must be buy or sell.');
  let confidence = optionalNumber(input.confidence, 'confidence');
  if (confidence !== null && confidence > 1) confidence /= 100; // accept 82 or 0.82
  if (confidence !== null && (confidence < 0 || confidence > 1)) throw new HttpError(400, 'INVALID_SIGNAL', 'confidence must be 0–1 or 0–100.');
  const issuedAt = input.issuedAt ? new Date(input.issuedAt) : new Date();
  if (Number.isNaN(issuedAt.getTime())) throw new HttpError(400, 'INVALID_SIGNAL', 'issuedAt must be a date.');

  const values = [
    input.externalId ? String(input.externalId).slice(0, 200) : null,
    pair,
    direction,
    confidence,
    input.timeframe ? String(input.timeframe).slice(0, 10).toUpperCase() : null,
    optionalNumber(input.entryPrice, 'entryPrice'),
    optionalNumber(input.takeProfit, 'takeProfit'),
    optionalNumber(input.stopLoss, 'stopLoss'),
    issuedAt,
    symbol,
    optionalNumber(input.takeProfit2, 'takeProfit2'),
    optionalNumber(input.takeProfit3, 'takeProfit3'),
    input.setup ? String(input.setup).slice(0, 200) : null,
    input.source === 'desk' ? 'desk' : 'api',
    input.publishedBy || null,
  ];
  const rr = rewardRatio({ entry_price: values[5], take_profit: values[6], stop_loss: values[7] });
  values.push(rr, isPremiumRR(rr));
  let rows;
  try {
    ({ rows } = await query(
      `INSERT INTO signals (external_id, pair, direction, confidence, timeframe, entry_price, take_profit, stop_loss, issued_at,
                            symbol, take_profit_2, take_profit_3, setup, source, published_by, reward_ratio, premium)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
       ON CONFLICT (external_id) DO NOTHING
       RETURNING *`,
      values,
    ));
  } catch (err) {
    // signals_one_open_per_pair: another admin device already published this market.
    if (err.code === '23505') throw new HttpError(409, 'ALREADY_OPEN', `There is already an open ${pair} signal.`);
    throw err;
  }
  if (rows[0]) return { signal: rows[0], created: true };
  const existing = await query(`SELECT * FROM signals WHERE external_id = $1`, [values[0]]);
  return { signal: existing.rows[0], created: false };
}

/** Called by your pipeline when a signal hits its target (win), its stop (loss), or times out (expired). */
export async function resolveSignal(id, input) {
  const status = String(input.status || '').toLowerCase();
  if (!['win', 'loss', 'breakeven', 'expired', 'cancelled'].includes(status)) {
    throw new HttpError(400, 'INVALID_STATUS', 'status must be win, loss, breakeven, expired or cancelled.');
  }
  const resolvedAt = input.resolvedAt ? new Date(input.resolvedAt) : new Date();
  const { rows } = await query(
    `UPDATE signals SET status = $2, close_price = $3, result_pips = $4, resolved_at = $5, result_r = $6, close_reason = $7, updated_at = now()
      WHERE (id::text = $1 OR external_id = $1) AND status = 'open'
      RETURNING *`,
    [
      String(id),
      status,
      optionalNumber(input.closePrice, 'closePrice'),
      optionalNumber(input.resultPips, 'resultPips'),
      resolvedAt,
      optionalNumber(input.resultR, 'resultR'),
      input.reason ? String(input.reason).slice(0, 120) : null,
    ],
  );
  if (rows[0]) return rows[0];
  const found = await query(`SELECT * FROM signals WHERE id::text = $1 OR external_id = $1`, [String(id)]);
  if (!found.rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Signal not found.');
  throw new HttpError(409, 'ALREADY_RESOLVED', `Signal is already ${found.rows[0].status}.`);
}

export function publicSignal(s, { includeLevels = true } = {}) {
  return {
    id: s.id,
    pair: s.pair,
    direction: s.direction,
    signal: s.direction === 'buy' ? 'Buy' : 'Sell',
    confidence: num(s.confidence),
    timeframe: s.timeframe,
    ...(includeLevels
      ? {
          entryPrice: num(s.entry_price),
          takeProfit: num(s.take_profit),
          stopLoss: num(s.stop_loss),
          targets: [num(s.take_profit), num(s.take_profit_2), num(s.take_profit_3)].filter((x) => x !== null),
          tpHit: s.tp_hit || 0,
        }
      : {}),
    symbol: s.symbol || null,
    setup: s.setup || null,
    rewardRatio: num(s.reward_ratio),
    premium: Boolean(s.premium),
    status: s.status,
    resultPips: num(s.result_pips),
    resultR: num(s.result_r),
    closeReason: s.close_reason || null,
    issuedAt: s.issued_at,
    resolvedAt: s.resolved_at,
    updatedAt: s.updated_at || s.resolved_at || s.issued_at,
  };
}

/**
 * What a subscriber sees. Free signals (reward below PREMIUM_MIN_RR) come in full. Code-locked ones
 * hide the direction and every level while open; they're placed with the subscriber's trade code and
 * shown in full once they close, so the track record stays complete.
 */
export function subscriberSignal(s) {
  if (!s.premium || s.status !== 'open') return publicSignal(s);
  const { direction, signal, setup, ...rest } = publicSignal(s, { includeLevels: false });
  return { ...rest, direction: null, signal: 'Locked', setup: null, locked: true, tpHit: s.tp_hit || 0 };
}

/** Open signals for paying subscribers, strongest first. */
export async function openSignals(limit = 100) {
  const { rows } = await query(
    `SELECT * FROM signals WHERE status = 'open' ORDER BY confidence DESC NULLS LAST, issued_at DESC LIMIT $1`,
    [limit],
  );
  return rows.map((s) => subscriberSignal(s));
}

const rate = (wins, losses) => (wins + losses > 0 ? Math.round((wins / (wins + losses)) * 1000) / 10 : null);

/**
 * The public track record. Only closed signals are shown; open signals are for subscribers.
 * Win rate = wins / (wins + losses). Expired and cancelled signals are counted but not in the rate.
 */
export async function trackRecord({ days = null } = {}) {
  const since = days ? `AND issued_at > now() - make_interval(days => ${Number(days)})` : '';
  const overall = await query(
    `SELECT
  CAST(COALESCE(SUM(CASE WHEN status = 'win' THEN 1 ELSE 0 END), 0) AS SIGNED) AS wins,
  CAST(COALESCE(SUM(CASE WHEN status = 'loss' THEN 1 ELSE 0 END), 0) AS SIGNED) AS losses,
  CAST(COALESCE(SUM(CASE WHEN status IN ('expired', 'breakeven') THEN 1 ELSE 0 END), 0) AS SIGNED) AS expired,
  CAST(COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) AS SIGNED) AS open,
  CAST(COALESCE(SUM(CASE WHEN status IN ('win', 'loss') THEN result_pips ELSE 0 END), 0) AS DOUBLE) AS net_pips,
  MIN(issued_at) AS first_signal_at
FROM signals 
WHERE status <> 'cancelled'
`,
  );
  const byPair = await query(
    `SELECT pair,
       SUM(CASE WHEN status = 'win' THEN 1 ELSE 0 END) AS wins,
       SUM(CASE WHEN status = 'loss' THEN 1 ELSE 0 END) AS losses,
       SUM(CASE WHEN status IN ('win', 'loss', 'breakeven', 'expired') THEN 1 ELSE 0 END) AS closed
FROM signals
WHERE status IN ('win', 'loss', 'breakeven', 'expired')
GROUP BY pair
ORDER BY closed DESC, pair
LIMIT 50`,
  );
  const monthly = await query(
    `SELECT to_char(date_trunc('month', resolved_at), 'YYYY-MM') AS month,
       count(*) FILTER (WHERE status = 'win')::int AS wins,
       count(*) FILTER (WHERE status = 'loss')::int AS losses
     FROM signals WHERE status IN ('win', 'loss') AND resolved_at > now() - interval '12 months'
     GROUP BY 1 ORDER BY 1`,
  );
  const recent = await query(
    `SELECT * FROM signals WHERE status IN ('win', 'loss', 'breakeven', 'expired') ${since} ORDER BY resolved_at DESC NULLS LAST LIMIT 25`,
  );

  const o = overall.rows[0];
  return {
    window: days ? `${days}d` : 'all',
    summary: {
      winRate: rate(o.wins, o.losses),
      wins: o.wins,
      losses: o.losses,
      expired: o.expired,
      closed: o.wins + o.losses + o.expired,
      open: o.open,
      netPips: Math.round(o.net_pips * 10) / 10,
      firstSignalAt: o.first_signal_at,
    },
    byPair: byPair.rows.map((r) => ({ pair: r.pair, wins: r.wins, losses: r.losses, closed: r.closed, winRate: rate(r.wins, r.losses) })),
    monthly: monthly.rows.map((r) => ({ month: r.month, wins: r.wins, losses: r.losses, winRate: rate(r.wins, r.losses) })),
    // Entry/target/stop of closed signals are fine to show; they're history now.
    recent: recent.rows.map((s) => publicSignal(s)),
  };
}

/** Desk: the stop moved (break-even / trailing) or a target was reached on an open signal. */
export async function updateOpenSignal(id, input) {
  const { rows: before } = await query(`SELECT * FROM signals WHERE (id::text = $1 OR external_id = $1)`, [String(id)]);
  const s = before[0];
  if (!s) throw new HttpError(404, 'NOT_FOUND', 'Signal not found.');
  if (s.status !== 'open') throw new HttpError(409, 'ALREADY_RESOLVED', `Signal is already ${s.status}.`);
  const stop = optionalNumber(input.stopLoss, 'stopLoss');
  const hit = input.tpHit === undefined ? s.tp_hit : Math.max(s.tp_hit, Math.min(3, Math.max(0, Math.round(Number(input.tpHit) || 0))));
  const { rows } = await query(
    `UPDATE signals SET stop_loss = COALESCE($2, stop_loss), tp_hit = $3, updated_at = now() WHERE id = $1 RETURNING *`,
    [s.id, stop, hit],
  );
  return { before: s, signal: rows[0] };
}

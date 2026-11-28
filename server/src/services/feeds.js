// Market data, charts and news for the dashboard. Admins pick the sources and paste API keys in the
// admin console; keys stay encrypted on the server, which fetches and caches the data, so subscribers
// only ever see the results.
import { query } from '../db.js';
import { open, seal } from '../lib/secretbox.js';
import { HttpError } from '../lib/util.js';

export const DEFAULTS = {
  // Live rates: "deriv" streams free public prices straight to the browser; "twelvedata" needs a key.
  rates: { provider: 'deriv', symbols: ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'BTC/USD', 'AUD/USD', 'USD/CAD', 'GBP/JPY'] },
  // Charts: TradingView's free embeddable widgets (no key), or off.
  charts: { provider: 'tradingview', symbols: ['FX:EURUSD', 'OANDA:XAUUSD', 'BITSTAMP:BTCUSD', 'FX:GBPUSD'], interval: '60' },
  // Trending investments: TradingView hot lists (no key), or quotes for your own list (Twelve Data or Finnhub key).
  investments: { provider: 'tradingview', symbols: ['SPY', 'QQQ', 'AAPL', 'NVDA', 'MSFT', 'TSLA', 'GLD'] },
  nyt: { enabled: false, sections: ['business', 'technology'] },
  x: { enabled: false, query: '(from:Reuters OR from:markets OR from:WSJmarkets OR from:FT OR from:CNBC) (stocks OR forex OR bitcoin OR gold OR "interest rates") -is:retweet lang:en', max: 20 },
  finnhub: { enabled: false, categories: ['general', 'forex', 'crypto'] },
  twelvedata: { enabled: false },
};
export const KEYS = Object.keys(DEFAULTS);
const NEEDS_KEY = new Set(['nyt', 'x', 'finnhub', 'twelvedata']);

export async function loadIntegrations() {
  const { rows } = await query(`SELECT * FROM integrations`);
  const out = {};
  for (const k of KEYS) {
    const r = rows.find((x) => x.key === k);
    out[k] = { config: { ...DEFAULTS[k], ...(r?.config || {}) }, secret: r?.secret_enc ? safeOpen(r.secret_enc) : null, hint: r?.secret_hint || null, status: r?.status || null, updatedAt: r?.updated_at || null };
  }
  return out;
}
function safeOpen(s) {
  try {
    return open(s);
  } catch {
    return null;
  }
}

/** What the admin page shows: settings, whether a key is saved (and its last 4), never the key. */
export function adminView(all) {
  return KEYS.map((k) => ({ key: k, config: all[k].config, needsKey: NEEDS_KEY.has(k), hasKey: Boolean(all[k].secret), hint: all[k].hint, status: all[k].status, updatedAt: all[k].updatedAt }));
}

const strList = (v, max, len = 40) => (Array.isArray(v) ? v.map((x) => String(x).trim().slice(0, len)).filter(Boolean).slice(0, max) : undefined);
function cleanConfig(key, c = {}) {
  const out = {};
  if ('enabled' in c) out.enabled = Boolean(c.enabled);
  if (key === 'rates') {
    if (c.provider) out.provider = ['deriv', 'twelvedata'].includes(c.provider) ? c.provider : 'deriv';
    if (c.symbols) out.symbols = strList(c.symbols, 20, 15);
  }
  if (key === 'charts') {
    if (c.provider) out.provider = ['tradingview', 'off'].includes(c.provider) ? c.provider : 'tradingview';
    if (c.symbols) out.symbols = strList(c.symbols, 8, 30);
    if (c.interval) out.interval = ['15', '60', '240', 'D'].includes(String(c.interval)) ? String(c.interval) : '60';
  }
  if (key === 'investments') {
    if (c.provider) out.provider = ['tradingview', 'twelvedata', 'finnhub', 'off'].includes(c.provider) ? c.provider : 'tradingview';
    if (c.symbols) out.symbols = strList(c.symbols, 20, 15);
  }
  if (key === 'nyt' && c.sections) out.sections = strList(c.sections, 4, 20)?.filter((s) => /^[a-z]+$/.test(s));
  if (key === 'x') {
    if (typeof c.query === 'string') out.query = c.query.trim().slice(0, 512);
    if (c.max) out.max = Math.min(50, Math.max(10, Math.round(Number(c.max)) || 20));
  }
  if (key === 'finnhub' && c.categories) out.categories = strList(c.categories, 4, 10)?.filter((s) => ['general', 'forex', 'crypto', 'merger'].includes(s));
  return out;
}

export async function saveIntegration(key, { config = {}, apiKey, clearKey }, userId) {
  if (!KEYS.includes(key)) throw new HttpError(404, 'NOT_FOUND', 'Unknown integration.');
  const { rows } = await query(`SELECT config FROM integrations WHERE key = $1`, [key]);
  const merged = { ...(rows[0]?.config || {}), ...cleanConfig(key, config) };
  const key_ = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (key_ && (key_.length < 8 || key_.length > 500)) throw new HttpError(400, 'INVALID_KEY', 'That API key looks too short or too long.');
  await query(
    `INSERT INTO integrations (key, config, secret_enc, secret_hint, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (key) DO UPDATE SET config = $2,
       secret_enc = CASE WHEN $6 THEN NULL WHEN $3::text IS NOT NULL THEN $3 ELSE integrations.secret_enc END,
       secret_hint = CASE WHEN $6 THEN NULL WHEN $3::text IS NOT NULL THEN $4 ELSE integrations.secret_hint END,
       status = CASE WHEN $3::text IS NOT NULL OR $6 THEN NULL ELSE integrations.status END,
       updated_by = $5, updated_at = now()`,
    [key, JSON.stringify(merged), key_ ? seal(key_) : null, key_ ? key_.slice(-4) : null, userId, Boolean(clearKey)],
  );
  cache.clear();
}
export const setStatus = (key, status) => query(`UPDATE integrations SET status = $2 WHERE key = $1`, [key, String(status).slice(0, 200)]).catch(() => {});

// ---------------------------------------------------------------------------
// Fetchers (each returns plain objects the dashboard renders)
async function getJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) }, signal: AbortSignal.timeout(10000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status === 'error' || data.fault) throw new Error(data.message || data.detail || data.title || data.fault?.faultstring || `HTTP ${res.status}`);
  return data;
}

export async function nytStories(key, sections) {
  const lists = await Promise.all(
    sections.map((s) => getJson(`https://api.nytimes.com/svc/topstories/v2/${encodeURIComponent(s)}.json?api-key=${encodeURIComponent(key)}`).then((d) => d.results || [])),
  );
  const seen = new Set();
  return lists
    .flat()
    .filter((a) => a.title && a.url && !seen.has(a.url) && seen.add(a.url))
    .sort((a, b) => new Date(b.published_date) - new Date(a.published_date))
    .slice(0, 24)
    .map((a) => {
      const img = (a.multimedia || []).find((m) => /thumb|Small|Standard/i.test(m.format)) || (a.multimedia || [])[0];
      return { source: 'The New York Times', section: a.section || null, title: a.title, summary: a.abstract || '', url: a.url, by: a.byline || null, at: a.published_date, image: img?.url || null };
    });
}

export async function finnhubNews(key, categories) {
  const lists = await Promise.all(categories.map((c) => getJson(`https://finnhub.io/api/v1/news?category=${c}&token=${encodeURIComponent(key)}`).then((d) => (Array.isArray(d) ? d.map((x) => ({ ...x, cat: c })) : []))));
  const seen = new Set();
  return lists
    .flat()
    .filter((a) => a.headline && a.url && !seen.has(a.url) && seen.add(a.url))
    .sort((a, b) => b.datetime - a.datetime)
    .slice(0, 30)
    .map((a) => ({ source: a.source || 'Finnhub', section: a.cat, title: a.headline, summary: a.summary || '', url: a.url, at: new Date(a.datetime * 1000).toISOString(), image: a.image || null, related: a.related || null }));
}

/** Recent posts matching the admin's search, most engaged first ("trending"). */
export async function xPosts(token, q, max) {
  const params = new URLSearchParams({
    query: q,
    max_results: String(max),
    'tweet.fields': 'created_at,public_metrics',
    expansions: 'author_id',
    'user.fields': 'name,username,profile_image_url,verified',
  });
  const d = await getJson(`https://api.x.com/2/tweets/search/recent?${params}`, { headers: { Authorization: `Bearer ${token}` } });
  const users = Object.fromEntries((d.includes?.users || []).map((u) => [u.id, u]));
  const score = (t) => (t.public_metrics?.like_count || 0) + 2 * (t.public_metrics?.retweet_count || 0) + (t.public_metrics?.reply_count || 0);
  return (d.data || [])
    .sort((a, b) => score(b) - score(a))
    .map((t) => {
      const u = users[t.author_id] || {};
      return {
        id: t.id, text: t.text, at: t.created_at, url: `https://x.com/${u.username || 'i'}/status/${t.id}`,
        author: { name: u.name || 'Unknown', handle: u.username || null, avatar: u.profile_image_url || null, verified: Boolean(u.verified) },
        likes: t.public_metrics?.like_count || 0, reposts: t.public_metrics?.retweet_count || 0, replies: t.public_metrics?.reply_count || 0,
      };
    });
}

export async function twelveQuotes(key, symbols) {
  if (!symbols.length) return [];
  const d = await getJson(`https://api.twelvedata.com/quote?symbol=${encodeURIComponent(symbols.join(','))}&apikey=${encodeURIComponent(key)}`);
  const map = symbols.length === 1 ? { [symbols[0]]: d } : d;
  return symbols
    .map((s) => map[s])
    .filter((q) => q && q.close && q.status !== 'error')
    .map((q) => ({ symbol: q.symbol, name: q.name || q.symbol, price: Number(q.close), change: Number(q.change), changePct: Number(q.percent_change), open: Number(q.open), high: Number(q.high), low: Number(q.low), marketOpen: q.is_market_open !== false }));
}

export async function finnhubQuotes(key, symbols) {
  const out = await Promise.all(
    symbols.map((s) =>
      getJson(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(s)}&token=${encodeURIComponent(key)}`)
        .then((q) => (q.c ? { symbol: s, name: s, price: q.c, change: q.d, changePct: q.dp, open: q.o, high: q.h, low: q.l } : null))
        .catch(() => null),
    ),
  );
  return out.filter(Boolean);
}

// ---------------------------------------------------------------------------
// Small cache so many subscribers cost one request to each provider.
const cache = new Map();
export async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  try {
    const value = await fn();
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch (err) {
    if (hit) return { ...hit.value, stale: true }; // keep showing the last good data
    throw err;
  }
}
export const clearFeedCache = () => cache.clear();

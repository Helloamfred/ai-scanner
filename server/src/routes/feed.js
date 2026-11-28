// Markets & news for the dashboard (subscribers and admins). Read-only: sources and keys are set by admins.
import { Router } from 'express';
import { ah } from '../lib/util.js';
import { requirePaidDevice } from '../middleware/guards.js';
import { resolveRole } from '../services/access.js';
import { cached, finnhubNews, finnhubQuotes, loadIntegrations, nytStories, setStatus, twelveQuotes, xPosts } from '../services/feeds.js';

export const feedRouter = Router();

// Admins always; subscribers with an active plan on their activated device.
async function requireViewer(req, res, next) {
  try {
    if (req.user?.email_verified_at && (await resolveRole(req.user)) === 'admin') return next();
  } catch (err) {
    return next(err);
  }
  const chain = [...requirePaidDevice];
  const run = (i) => (i >= chain.length ? next() : chain[i](req, res, (err) => (err ? next(err) : run(i + 1))));
  run(0);
}
feedRouter.use(requireViewer);

async function safe(name, fn) {
  try {
    const items = await fn();
    return { items: items.items || items };
  } catch (err) {
    console.error(`[feed:${name}]`, err.message);
    setStatus(name, `Error: ${err.message}`);
    return { items: [], error: 'This source is not responding right now.' };
  }
}

feedRouter.get(
  '/config',
  ah(async (req, res) => {
    const i = await loadIntegrations();
    res.json({
      rates: { provider: i.rates.config.provider === 'twelvedata' && i.twelvedata.secret ? 'twelvedata' : 'deriv', symbols: i.rates.config.symbols },
      charts: i.charts.config,
      investments: { provider: ['twelvedata', 'finnhub'].includes(i.investments.config.provider) && !i[i.investments.config.provider].secret ? 'tradingview' : i.investments.config.provider, symbols: i.investments.config.symbols },
      news: {
        nyt: Boolean(i.nyt.config.enabled && i.nyt.secret),
        finnhub: Boolean(i.finnhub.config.enabled && i.finnhub.secret),
        x: Boolean(i.x.config.enabled && i.x.secret),
      },
    });
  }),
);

feedRouter.get(
  '/quotes',
  ah(async (req, res) => {
    const i = await loadIntegrations();
    if (i.rates.config.provider !== 'twelvedata' || !i.twelvedata.secret) return res.json({ provider: 'deriv', items: [] });
    const syms = i.rates.config.symbols;
    res.json({ provider: 'twelvedata', ...(await safe('twelvedata', () => cached(`q:${syms}`, 20000, async () => ({ items: await twelveQuotes(i.twelvedata.secret, syms) })))) });
  }),
);

feedRouter.get(
  '/investments',
  ah(async (req, res) => {
    const i = await loadIntegrations();
    const p = i.investments.config.provider;
    const syms = i.investments.config.symbols;
    if (p === 'twelvedata' && i.twelvedata.secret) return res.json({ provider: p, ...(await safe('twelvedata', () => cached(`inv:t:${syms}`, 60000, async () => ({ items: await twelveQuotes(i.twelvedata.secret, syms) })))) });
    if (p === 'finnhub' && i.finnhub.secret) return res.json({ provider: p, ...(await safe('finnhub', () => cached(`inv:f:${syms}`, 60000, async () => ({ items: await finnhubQuotes(i.finnhub.secret, syms) })))) });
    res.json({ provider: p === 'off' ? 'off' : 'tradingview', items: [] });
  }),
);

feedRouter.get(
  '/news',
  ah(async (req, res) => {
    const i = await loadIntegrations();
    const out = {};
    if (i.nyt.config.enabled && i.nyt.secret) out.nyt = await safe('nyt', () => cached(`nyt:${i.nyt.config.sections}`, 10 * 60000, async () => ({ items: await nytStories(i.nyt.secret, i.nyt.config.sections) })));
    if (i.finnhub.config.enabled && i.finnhub.secret) out.finnhub = await safe('finnhub', () => cached(`fh:${i.finnhub.config.categories}`, 10 * 60000, async () => ({ items: await finnhubNews(i.finnhub.secret, i.finnhub.config.categories) })));
    res.json(out);
  }),
);

feedRouter.get(
  '/social',
  ah(async (req, res) => {
    const i = await loadIntegrations();
    if (!i.x.config.enabled || !i.x.secret) return res.json({});
    // X's API is rate-limited and paid per read, so posts refresh every 15 minutes for everyone.
    res.json({ x: await safe('x', () => cached(`x:${i.x.config.query}`, 15 * 60000, async () => ({ items: await xPosts(i.x.secret, i.x.config.query, i.x.config.max) }))) });
  }),
);

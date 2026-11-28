import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';
import { clearFeedCache } from '../src/services/feeds.js';

const app = createApp();
const PASSWORD = 'correct-horse-battery';
let calls = [];
vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
  const u = String(url);
  calls.push(u);
  const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
  if (u.startsWith('https://api.nytimes.com/svc/topstories/v2/business.json')) {
    if (!u.includes('api-key=nyt-good-key')) return json({ fault: { faultstring: 'Invalid ApiKey' } }, 401);
    return json({ results: [{ title: 'Markets rally', abstract: 'Stocks rose.', url: 'https://www.nytimes.com/a', byline: 'By A', published_date: '2026-11-27T10:00:00-05:00', section: 'business', multimedia: [{ url: 'https://static01.nyt.com/a.jpg', format: 'threeByTwoSmallAt2X' }] }] });
  }
  if (u.startsWith('https://api.x.com/2/tweets/search/recent')) {
    return json({ data: [{ id: '1', text: 'quiet', author_id: 'u', created_at: '2026-11-27T10:00:00Z', public_metrics: { like_count: 1, retweet_count: 0, reply_count: 0 } },
      { id: '2', text: 'Gold hits a record', author_id: 'u', created_at: '2026-11-27T09:00:00Z', public_metrics: { like_count: 900, retweet_count: 300, reply_count: 40 } }],
      includes: { users: [{ id: 'u', name: 'Newsroom', username: 'newsroom', verified: true }] } });
  }
  if (u.startsWith('https://api.twelvedata.com/quote')) return json({ 'EUR/USD': { symbol: 'EUR/USD', name: 'Euro / US Dollar', close: '1.0841', change: '0.0012', percent_change: '0.11' }, 'GBP/USD': { symbol: 'GBP/USD', close: '1.27', change: '-0.001', percent_change: '-0.08' } });
  throw new Error(`Unexpected fetch ${u}`);
}));

async function verified(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  return agent;
}
async function subscriber(email) {
  const agent = await verified(email);
  await agent.post('/api/billing/mock/pay').send({ plan: 'quarterly' }).expect(200);
  await agent.post('/api/devices/activate').expect(200);
  return agent;
}

beforeAll(async () => {
  await runMigrations({ log: false });
});
beforeEach(async () => {
  outbox.length = 0;
  calls = [];
  clearFeedCache();
  await pool.query('TRUNCATE users, auth_events, integrations RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await pool.end();
});

describe('markets & news sources', () => {
  it('keeps API keys write-only and lets admins test them', async () => {
    const admin = await verified('boss@example.com');
    const saved = (await admin.put('/api/admin/integrations/nyt').send({ config: { enabled: true, sections: ['business'] }, apiKey: 'nyt-wrong-key' }).expect(200)).body;
    const nyt = saved.integrations.find((x) => x.key === 'nyt');
    expect(nyt).toMatchObject({ hasKey: true, hint: '-key', needsKey: true, config: { enabled: true, sections: ['business'] } });
    expect(JSON.stringify(saved)).not.toContain('nyt-wrong-key');
    const bad = await admin.post('/api/admin/integrations/nyt/test').expect(400);
    expect(bad.body.message).toMatch(/Invalid ApiKey/);
    await admin.put('/api/admin/integrations/nyt').send({ apiKey: 'nyt-good-key' }).expect(200);
    expect((await admin.post('/api/admin/integrations/nyt/test').expect(200)).body.message).toMatch(/1 stories/);
    const raw = await pool.query(`SELECT secret_enc FROM integrations WHERE key = 'nyt'`);
    expect(raw.rows[0].secret_enc).not.toContain('nyt-good-key');
  });

  it('gives subscribers the news, trending posts and quotes, but not the settings', async () => {
    const admin = await verified('boss@example.com');
    await admin.put('/api/admin/integrations/nyt').send({ config: { enabled: true, sections: ['business'] }, apiKey: 'nyt-good-key' }).expect(200);
    await admin.put('/api/admin/integrations/x').send({ config: { enabled: true }, apiKey: 'x-bearer-token-123' }).expect(200);
    await admin.put('/api/admin/integrations/twelvedata').send({ config: { enabled: true }, apiKey: 'td-key-12345' }).expect(200);
    await admin.put('/api/admin/integrations/rates').send({ config: { provider: 'twelvedata', symbols: ['EUR/USD', 'GBP/USD'] } }).expect(200);

    const user = await subscriber('member@example.com');
    await user.put('/api/admin/integrations/nyt').send({ apiKey: 'mine-mine-mine' }).expect(403);
    const cfg = (await user.get('/api/feed/config').expect(200)).body;
    expect(cfg).toMatchObject({ rates: { provider: 'twelvedata' }, news: { nyt: true, x: true, finnhub: false }, charts: { provider: 'tradingview' } });

    const news = (await user.get('/api/feed/news').expect(200)).body;
    expect(news.nyt.items[0]).toMatchObject({ source: 'The New York Times', title: 'Markets rally', image: 'https://static01.nyt.com/a.jpg' });
    const social = (await user.get('/api/feed/social').expect(200)).body;
    expect(social.x.items.map((p) => p.id)).toEqual(['2', '1']); // most engaged first
    expect(social.x.items[0]).toMatchObject({ url: 'https://x.com/newsroom/status/2', author: { handle: 'newsroom' } });
    const q = (await user.get('/api/feed/quotes').expect(200)).body;
    expect(q.items[0]).toMatchObject({ symbol: 'EUR/USD', price: 1.0841, changePct: 0.11 });

    // Cached: a second subscriber view doesn't call the providers again.
    const before = calls.length;
    await user.get('/api/feed/news').expect(200);
    await user.get('/api/feed/social').expect(200);
    expect(calls.length).toBe(before);
    expect(calls.every((c) => !c.includes('Authorization'))).toBe(true);
  });

  it('is only for subscribers with an active plan', async () => {
    const free = await verified('free@example.com');
    await free.get('/api/feed/config').expect(402);
    await request(app).get('/api/feed/news').expect(401);
  });
});

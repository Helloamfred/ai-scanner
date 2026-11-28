import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';

const app = createApp();
const ADMIN = { 'x-admin-key': 'test-admin-key' };
const PASSWORD = 'correct-horse-battery';

async function verifiedUser(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  return agent;
}

async function subscriber(email) {
  const agent = await verifiedUser(email);
  await agent.post('/api/billing/mock/pay').send({ plan: 'quarterly' }).expect(200);
  await agent.post('/api/devices/activate').expect(200);
  return agent;
}

const review = { rating: 5, title: 'Saves me time', body: 'I run one scan in the morning instead of checking every chart.', displayName: 'Wanjiku M.', country: 'Kenya' };

beforeAll(async () => {
  await runMigrations({ log: false });
});
beforeEach(async () => {
  outbox.length = 0;
  await pool.query('TRUNCATE users, auth_events, signals RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await pool.end();
});

describe('admin API', () => {
  it('needs the admin key', async () => {
    await request(app).post('/api/admin/signals').send({ pair: 'EURUSD', direction: 'buy' }).expect(401);
    await request(app).post('/api/admin/signals').set('x-admin-key', 'nope').send({ pair: 'EURUSD', direction: 'buy' }).expect(401);
  });

  it('logs signals, ignores duplicates by externalId, and validates input', async () => {
    const res = await request(app)
      .post('/api/admin/signals')
      .set(ADMIN)
      .send({ externalId: 'run1-eurusd', pair: 'eurusd', direction: 'BUY', confidence: 82, timeframe: 'h1', entryPrice: 1.0832, takeProfit: 1.088, stopLoss: 1.08 })
      .expect(201);
    expect(res.body.signal).toMatchObject({ pair: 'EUR/USD', direction: 'buy', confidence: 0.82, timeframe: 'H1', entryPrice: 1.0832, created: true });

    const dup = await request(app).post('/api/admin/signals').set(ADMIN).send({ externalId: 'run1-eurusd', pair: 'EURUSD', direction: 'buy' }).expect(201);
    expect(dup.body.signal.created).toBe(false);
    expect(dup.body.signal.id).toBe(res.body.signal.id);

    const batch = await request(app)
      .post('/api/admin/signals')
      .set(ADMIN)
      .send([{ pair: 'BTCUSDT', direction: 'sell' }, { pair: 'XAU/USD', direction: 'buy' }])
      .expect(201);
    expect(batch.body.signals.map((s) => s.pair)).toEqual(['BTC/USDT', 'XAU/USD']);

    await request(app).post('/api/admin/signals').set(ADMIN).send({ pair: 'not a pair', direction: 'buy' }).expect(400);
    await request(app).post('/api/admin/signals').set(ADMIN).send({ pair: 'EURUSD', direction: 'hold' }).expect(400);
  });
});

describe('dashboard signals and public track record', () => {
  it('shows open signals to subscribers and real accuracy to everyone', async () => {
    const make = (pair, direction, confidence, externalId) =>
      request(app).post('/api/admin/signals').set(ADMIN).send({ pair, direction, confidence, externalId }).expect(201);
    await make('EURUSD', 'buy', 0.9, 'a');
    await make('EURUSD', 'sell', 0.7, 'b');
    await make('GBPUSD', 'buy', 0.6, 'c');
    await make('USDJPY', 'buy', 0.8, 'd');
    await make('USDJPY', 'sell', 0.5, 'e');

    const agent = await subscriber('sub@example.com');
    const open = await agent.get('/api/scanner/pairs').expect(200);
    expect(open.body.results.map((r) => r.confidence)).toEqual([0.9, 0.8, 0.7, 0.6, 0.5]); // strongest first

    // Nothing closed yet: no win rate to show.
    const empty = await request(app).get('/api/public/track-record').expect(200);
    expect(empty.body.summary).toMatchObject({ winRate: null, closed: 0, open: 5 });

    await request(app).post('/api/admin/signals/a/resolve').set(ADMIN).send({ status: 'win', resultPips: 40 }).expect(200);
    await request(app).post('/api/admin/signals/b/resolve').set(ADMIN).send({ status: 'loss', resultPips: -20 }).expect(200);
    await request(app).post('/api/admin/signals/c/resolve').set(ADMIN).send({ status: 'win', resultPips: 30 }).expect(200);
    await request(app).post('/api/admin/signals/d/resolve').set(ADMIN).send({ status: 'expired' }).expect(200);
    await request(app).post('/api/admin/signals/a/resolve').set(ADMIN).send({ status: 'loss' }).expect(409);
    await request(app).post('/api/admin/signals/zzz/resolve').set(ADMIN).send({ status: 'win' }).expect(404);

    const tr = await request(app).get('/api/public/track-record').expect(200);
    expect(tr.body.summary).toMatchObject({ wins: 2, losses: 1, expired: 1, closed: 4, open: 1, winRate: 66.7, netPips: 50 });
    const eur = tr.body.byPair.find((p) => p.pair === 'EUR/USD');
    expect(eur).toMatchObject({ wins: 1, losses: 1, winRate: 50 });
    expect(tr.body.recent).toHaveLength(4);
    expect(tr.body.recent.every((s) => s.status !== 'open')).toBe(true);

    // The open USD/JPY sell is still for subscribers only.
    const stillOpen = await agent.get('/api/scanner/pairs').expect(200);
    expect(stillOpen.body.results.map((r) => r.pair)).toEqual(['USD/JPY']);
  });
});

describe('reviews', () => {
  it('only lets paying subscribers review, and only shows approved reviews', async () => {
    const visitor = await verifiedUser('free@example.com');
    const mine = await visitor.get('/api/reviews/mine').expect(200);
    expect(mine.body.eligible).toBe(false);
    await visitor.put('/api/reviews/mine').send(review).expect(403);

    const sub = await subscriber('paid@example.com');
    expect((await sub.get('/api/reviews/mine')).body.eligible).toBe(true);
    await sub.put('/api/reviews/mine').send({ ...review, body: 'short' }).expect(400);
    await sub.put('/api/reviews/mine').send({ ...review, body: 'Great, visit https://spam.example for more info' }).expect(400);
    const saved = await sub.put('/api/reviews/mine').send(review).expect(200);
    expect(saved.body.review.status).toBe('pending');

    // Pending reviews aren't public.
    expect((await request(app).get('/api/public/reviews')).body.summary.count).toBe(0);

    const pending = await request(app).get('/api/admin/reviews').set(ADMIN).expect(200);
    expect(pending.body.reviews[0].email).toBe('paid@example.com');
    await request(app).post(`/api/admin/reviews/${pending.body.reviews[0].id}`).set(ADMIN).send({ status: 'published' }).expect(200);

    const pub = await request(app).get('/api/public/reviews').expect(200);
    expect(pub.body.summary).toMatchObject({ count: 1, average: 5 });
    expect(pub.body.summary.distribution['5']).toBe(1);
    expect(pub.body.reviews[0]).toMatchObject({ displayName: 'Wanjiku M.', verified: true });
    expect(pub.body.reviews[0].email).toBeUndefined();

    // Editing sends it back for approval.
    await sub.put('/api/reviews/mine').send({ ...review, rating: 4 }).expect(200);
    expect((await request(app).get('/api/public/reviews')).body.summary.count).toBe(0);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';
import { expirePending } from '../src/services/execution.js';

const app = createApp();
const ADMIN = { 'x-admin-key': 'test-admin-key' };
const PASSWORD = 'correct-horse-battery';

// Fake OANDA
let oandaOrders = [];
vi.stubGlobal(
  'fetch',
  vi.fn(async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/summary')) {
      return opts.headers?.Authorization === 'Bearer good-token-1234567890'
        ? new Response(JSON.stringify({ account: { currency: 'USD' } }), { status: 200 })
        : new Response(JSON.stringify({ errorMessage: 'Insufficient authorization' }), { status: 401 });
    }
    if (u.endsWith('/orders')) {
      oandaOrders.push({ url: u, auth: opts.headers.Authorization, body: JSON.parse(opts.body) });
      return new Response(JSON.stringify({ orderFillTransaction: { id: '6789', price: '1.08345' } }), { status: 201 });
    }
    throw new Error(`Unexpected fetch ${u}`);
  }),
);

async function subscriber(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  await agent.post('/api/billing/mock/pay').send({ plan: 'quarterly' }).expect(200);
  await agent.post('/api/devices/activate').expect(200);
  return agent;
}

async function paperAccount(agent, rules = {}) {
  const { body } = await agent.post('/api/trading/accounts').send({ kind: 'paper', label: 'Paper' }).expect(201);
  const r = await agent.patch(`/api/trading/accounts/${body.account.id}`).send({ acceptRisk: true, enabled: true, lotSize: 0.1, maxLot: 0.5, ...rules }).expect(200);
  return r.body.account;
}

const signal = (extra = {}) =>
  request(app).post('/api/admin/signals').set(ADMIN).send({ pair: 'EURUSD', direction: 'buy', entryPrice: 1.0832, stopLoss: 1.08, takeProfit: 1.088, ...extra });

beforeAll(async () => {
  await runMigrations({ log: false });
});
beforeEach(async () => {
  outbox.length = 0;
  oandaOrders = [];
  await pool.query('TRUNCATE users, auth_events, signals RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await pool.end();
});

describe('linking accounts and rules', () => {
  it('needs the risk confirmation and a connected account before turning on', async () => {
    const agent = await subscriber('rules@example.com');
    const { body } = await agent.post('/api/trading/accounts').send({ kind: 'paper' }).expect(201);
    const id = body.account.id;
    const noRisk = await agent.patch(`/api/trading/accounts/${id}`).send({ enabled: true }).expect(400);
    expect(noRisk.body.error).toBe('RISK_NOT_ACCEPTED');
    await agent.patch(`/api/trading/accounts/${id}`).send({ lotSize: 2, maxLot: 1 }).expect(400);
    await agent.patch(`/api/trading/accounts/${id}`).send({ allowedPairs: ['nope'] }).expect(400);
    const ok = await agent.patch(`/api/trading/accounts/${id}`).send({ acceptRisk: true, enabled: true, allowedPairs: ['EUR/USD'], symbolSuffix: 'm' }).expect(200);
    expect(ok.body.account).toMatchObject({ enabled: true, riskAccepted: true, allowedPairs: ['EUR/USD'], symbolSuffix: 'm' });
  });

  it('verifies OANDA details and never returns the token', async () => {
    const agent = await subscriber('oanda@example.com');
    await agent.post('/api/trading/accounts').send({ kind: 'oanda', accountId: '101-004-1234567-001', token: 'wrong-token-1234567890' }).expect(400);
    const { body } = await agent.post('/api/trading/accounts').send({ kind: 'oanda', accountId: '101-004-1234567-001', token: 'good-token-1234567890' }).expect(201);
    expect(body.account.status).toBe('connected');
    expect(JSON.stringify(body)).not.toContain('good-token');
    const stored = (await pool.query(`SELECT credentials_enc FROM trading_accounts`)).rows[0].credentials_enc;
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain('good-token');

    await agent.patch(`/api/trading/accounts/${body.account.id}`).send({ acceptRisk: true, enabled: true, mode: 'auto', lotSize: 0.2 }).expect(200);
    await signal({ direction: 'sell' }).expect(201);
    expect(oandaOrders).toHaveLength(1);
    expect(oandaOrders[0].auth).toBe('Bearer good-token-1234567890');
    expect(oandaOrders[0].body.order).toMatchObject({ type: 'MARKET', instrument: 'EUR_USD', units: '-20000', stopLossOnFill: { price: '1.08' }, takeProfitOnFill: { price: '1.088' } });
    const hist = (await agent.get('/api/trading/requests').expect(200)).body.requests;
    expect(hist[0]).toMatchObject({ status: 'executed', decidedVia: 'auto', brokerOrderId: '6789', fillPrice: 1.08345 });
  });
});

describe('approvals', () => {
  it('waits for approval, then executes once', async () => {
    const agent = await subscriber('appr@example.com');
    await paperAccount(agent, { symbolSuffix: 'm' });
    const s = await signal().expect(201);
    expect(s.body.signal.tradeRequests).toBe(1);

    const pending = (await agent.get('/api/trading/requests?status=pending').expect(200)).body.requests;
    expect(pending[0]).toMatchObject({ status: 'pending', symbol: 'EURUSDm', volume: 0.1, pair: 'EUR/USD', stopLoss: 1.08 });

    const done = await agent.post(`/api/trading/requests/${pending[0].id}/approve`).expect(200);
    expect(done.body.status).toBe('executed');
    const again = await agent.post(`/api/trading/requests/${pending[0].id}/approve`).expect(200);
    expect(again.body.status).toBe('executed'); // double click doesn't trade twice
    const hist = (await agent.get('/api/trading/requests').expect(200)).body.requests;
    expect(hist).toHaveLength(1);
    expect(hist[0].decidedVia).toBe('site');
  });

  it('skips, expires, and ignores other people', async () => {
    const a = await subscriber('a@example.com');
    const b = await subscriber('b@example.com');
    await paperAccount(a);
    await signal().expect(201);
    const [req] = (await a.get('/api/trading/requests?status=pending')).body.requests;
    await b.post(`/api/trading/requests/${req.id}/approve`).expect(404); // not theirs
    expect((await a.post(`/api/trading/requests/${req.id}/skip`).expect(200)).body.status).toBe('skipped');

    await signal({ pair: 'GBPUSD', externalId: 'g1' }).expect(201);
    await pool.query(`UPDATE trade_requests SET expires_at = now() - interval '1 second' WHERE status = 'pending'`);
    expect(await expirePending()).toBe(1);
    const hist = (await a.get('/api/trading/requests')).body.requests.map((r) => r.status).sort();
    expect(hist).toEqual(['expired', 'skipped']);
  });

  it('follows the rules: pairs, stop loss, max open trades, active plan', async () => {
    const agent = await subscriber('lim@example.com');
    await paperAccount(agent, { mode: 'auto', allowedPairs: ['EUR/USD', 'GBP/USD'], maxOpenTrades: 1 });

    expect((await signal({ pair: 'USDJPY' })).body.signal.tradeRequests).toBe(0); // pair not allowed
    await signal({ externalId: 'e1' }).expect(201); // executes (auto)
    await signal({ pair: 'GBPUSD', externalId: 'g1' }).expect(201); // over the open-trade limit
    await signal({ externalId: 'e2', stopLoss: null }).expect(201); // no stop loss

    const hist = (await agent.get('/api/trading/requests')).body.requests;
    const by = Object.fromEntries(hist.map((r) => [`${r.pair}-${r.stopLoss}`, r]));
    expect(by['EUR/USD-1.08']).toMatchObject({ status: 'executed' });
    expect(by['GBP/USD-1.08']).toMatchObject({ status: 'rejected' });
    expect(by['GBP/USD-1.08'].error).toMatch(/limit is 1/);
    expect(by['EUR/USD-null'].error).toMatch(/no stop loss/);

    // Closing the signal frees the slot; an expired plan stops new requests.
    await request(app).post('/api/admin/signals/e1/resolve').set(ADMIN).send({ status: 'win' }).expect(200);
    await pool.query(`UPDATE subscriptions SET current_period_end = now() - interval '1 minute'`);
    expect((await signal({ externalId: 'e3' })).body.signal.tradeRequests).toBe(0);
  });

  it('expires pending approvals when the signal closes', async () => {
    const agent = await subscriber('close@example.com');
    await paperAccount(agent);
    await signal({ externalId: 'c1' }).expect(201);
    await request(app).post('/api/admin/signals/c1/resolve').set(ADMIN).send({ status: 'loss' }).expect(200);
    const [r] = (await agent.get('/api/trading/requests')).body.requests;
    expect(r.status).toBe('expired');
  });
});

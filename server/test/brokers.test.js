import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';
import { derivLimits, brokerSymbol } from '../src/services/brokers.js';

const app = createApp();
const ADMIN = { 'x-admin-key': 'test-admin-key' };
const PASSWORD = 'correct-horse-battery';

// Fake Deriv WebSocket API: one token per account, records every buy.
const TOKENS = { 'good-deriv-token': { loginid: 'CR1234567', currency: 'USD', is_virtual: 0, scopes: ['read', 'trade'], balance: 100 },
  'read-only-token': { loginid: 'CR1234567', currency: 'USD', is_virtual: 0, scopes: ['read'], balance: 100 } };
let buys = [];
class FakeDerivWS {
  constructor(url) { this.url = url; setTimeout(() => this.onopen?.(), 5); }
  send(raw) {
    const m = JSON.parse(raw);
    const reply = (o) => setTimeout(() => this.onmessage?.({ data: JSON.stringify({ req_id: m.req_id, ...o }) }), 5);
    if (m.authorize) {
      const a = TOKENS[m.authorize];
      return reply(a ? { authorize: a } : { error: { code: 'InvalidToken', message: 'The token is invalid.' } });
    }
    if (m.buy) {
      buys.push(m.parameters);
      if (m.parameters.multiplier === 7) return reply({ error: { code: 'ContractCreationFailure', message: 'Multiplier is not in acceptable range.' } });
      return reply({ buy: { contract_id: 555001, buy_price: m.price } });
    }
    reply({ error: { code: 'Unknown', message: 'unexpected' } });
  }
  close() {}
}
vi.stubGlobal('WebSocket', FakeDerivWS);

async function subscriber(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  await agent.post('/api/billing/mock/pay').send({ plan: 'quarterly' }).expect(200);
  await agent.post('/api/devices/activate').expect(200);
  return agent;
}
const deskSignal = (over = {}) =>
  request(app).post('/api/admin/signals').set(ADMIN).send({
    pair: 'EURUSD', symbol: 'frxEURUSD', direction: 'buy', entryPrice: 1.08, stopLoss: 1.0746, takeProfit: 1.0854, takeProfit2: 1.0908, takeProfit3: 1.0962, ...over,
  });

beforeAll(async () => {
  await runMigrations({ log: false });
});
beforeEach(async () => {
  outbox.length = 0;
  buys = [];
  await pool.query('TRUNCATE users, auth_events, signals RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await pool.end();
});

describe('Deriv by account ID', () => {
  it('links with account ID + token, checks the ID and the trade scope, and hides the token', async () => {
    const agent = await subscriber('deriv@example.com');
    await agent.post('/api/trading/accounts').send({ kind: 'deriv', accountId: 'CR1234567', token: 'bad-token-123' }).expect(400);
    const wrong = await agent.post('/api/trading/accounts').send({ kind: 'deriv', accountId: 'CR7654321', token: 'good-deriv-token' }).expect(400);
    expect(wrong.body.error).toBe('WRONG_ACCOUNT');
    const scope = await agent.post('/api/trading/accounts').send({ kind: 'deriv', accountId: 'CR1234567', token: 'read-only-token' }).expect(400);
    expect(scope.body.error).toBe('NO_TRADE_SCOPE');
    const ok = await agent.post('/api/trading/accounts').send({ kind: 'deriv', accountId: 'cr1234567', token: 'good-deriv-token' }).expect(201);
    expect(ok.body.account).toMatchObject({ kind: 'deriv', brokerAccountId: 'CR1234567', brokerName: 'Deriv', currency: 'USD', status: 'connected', stake: 5, multiplier: 100, tpLevel: 1 });
    expect(JSON.stringify(ok.body)).not.toContain('good-deriv-token');
    await agent.post('/api/trading/accounts').send({ kind: 'deriv', accountId: 'CR1234567', token: 'good-deriv-token' }).expect(409);
  });

  it('places a Multipliers trade with stop loss and take profit amounts when the subscriber presses Place trade', async () => {
    const agent = await subscriber('place@example.com');
    const { body } = await agent.post('/api/trading/accounts').send({ kind: 'deriv', accountId: 'CR1234567', token: 'good-deriv-token' }).expect(201);
    await agent.patch(`/api/trading/accounts/${body.account.id}`).send({ acceptRisk: true, enabled: true, stake: 10, multiplier: 50, tpLevel: 2 }).expect(200);

    const sig = (await deskSignal().expect(201)).body.signal;
    const pending = (await agent.get('/api/trading/requests?status=pending').expect(200)).body.requests;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ signalId: sig.id, symbol: 'frxEURUSD', stake: 10, takeProfit: 1.0908, account: { kind: 'deriv', multiplier: 50 } });
    expect(buys).toHaveLength(0); // nothing happens until they accept

    const done = await agent.post(`/api/trading/requests/${pending[0].id}/approve`).expect(200);
    expect(done.body).toMatchObject({ status: 'executed', brokerOrderId: '555001' });
    // 10 × 50 × (0.0054 / 1.08) = 2.50 stop; TP2 is 0.0108 away = 5.00
    expect(buys[0]).toMatchObject({ amount: 10, basis: 'stake', contract_type: 'MULTUP', currency: 'USD', multiplier: 50, symbol: 'frxEURUSD', limit_order: { stop_loss: 2.5, take_profit: 5 } });
  });

  it('reports a broker refusal as failed, with the reason', async () => {
    const agent = await subscriber('refuse@example.com');
    const { body } = await agent.post('/api/trading/accounts').send({ kind: 'deriv', token: 'good-deriv-token' }).expect(201);
    await agent.patch(`/api/trading/accounts/${body.account.id}`).send({ acceptRisk: true, enabled: true, multiplier: 7 }).expect(200);
    await deskSignal({ pair: 'Volatility 75 Index', symbol: 'R_75', entryPrice: 5000, stopLoss: 4950, takeProfit: 5050 }).expect(201);
    const [r] = (await agent.get('/api/trading/requests?status=pending')).body.requests;
    expect(r.symbol).toBe('R_75');
    const done = await agent.post(`/api/trading/requests/${r.id}/approve`).expect(200);
    expect(done.body.status).toBe('failed');
    expect(done.body.error).toMatch(/multiplier/i);
  });
});

describe('markets a broker does not offer', () => {
  it('rejects synthetic indices on a regular MT broker but maps them for Deriv and Deriv MT5', () => {
    const sig = { pair: 'Volatility 75 Index', symbol: 'R_75' };
    expect(brokerSymbol({ kind: 'metaapi', server: 'Exness-MT5Real8' }, sig)).toBeNull();
    expect(brokerSymbol({ kind: 'metaapi', server: 'Deriv-Server' }, sig)).toBe('Volatility 75 Index');
    expect(brokerSymbol({ kind: 'deriv' }, sig)).toBe('R_75');
    expect(brokerSymbol({ kind: 'oanda' }, sig)).toBeNull();
    expect(brokerSymbol({ kind: 'deriv' }, { pair: 'XAU/USD' })).toBe('frxXAUUSD');
    expect(brokerSymbol({ kind: 'metaapi', symbol_suffix: 'm' }, { pair: 'EUR/USD' })).toBe('EURUSDm');
  });

  it('turns price levels into Deriv amounts, never risking more than the stake', () => {
    expect(derivLimits({ stake: 10, multiplier: 100, entry: 100, stopLoss: 98, takeProfit: 103 })).toEqual({ stop_loss: 10, take_profit: 30 });
    expect(derivLimits({ stake: 10, multiplier: 100, entry: 100, stopLoss: 99.5, takeProfit: 101 })).toEqual({ stop_loss: 5, take_profit: 10 });
  });
});

describe('target hit rates', () => {
  it('shows how often past signals reached TP1/TP2/TP3 once there are 10 closed', async () => {
    const agent = await subscriber('stats@example.com');
    expect((await agent.get('/api/me/target-stats').expect(200)).body.overall).toBeNull();
    for (let i = 0; i < 10; i++) {
      const { body } = await deskSignal({ externalId: `t${i}` }).expect(201);
      await pool.query(`UPDATE signals SET tp_hit = $2 WHERE id = $1`, [body.signal.id, i < 6 ? (i < 3 ? 2 : 1) : 0]);
      await request(app).post(`/api/admin/signals/t${i}/resolve`).set(ADMIN).send({ status: i < 6 ? 'win' : 'loss' }).expect(200);
    }
    const st = (await agent.get('/api/me/target-stats').expect(200)).body;
    expect(st.overall).toEqual({ n: 10, tp: [60, 30, 0] });
    expect(st.byPair['EUR/USD'].tp[0]).toBe(60);
  });
});

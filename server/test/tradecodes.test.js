import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';
import { normalizeCode, rewardRatio } from '../src/services/tradecodes.js';

const app = createApp();
const ADMIN = { 'x-admin-key': 'test-admin-key' };
const PASSWORD = 'correct-horse-battery';

async function subscriber(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  await agent.post('/api/billing/mock/pay').send({ plan: 'quarterly' }).expect(200);
  await agent.post('/api/devices/activate').expect(200);
  return agent;
}
async function paperAccount(agent) {
  const { body } = await agent.post('/api/trading/accounts').send({ kind: 'paper', label: 'Paper' }).expect(201);
  await agent.patch(`/api/trading/accounts/${body.account.id}`).send({ acceptRisk: true, enabled: true, lotSize: 0.1, maxLot: 0.5 }).expect(200);
  return body.account.id;
}
// 1.7R: free.  3R: code-locked.
const free = () => request(app).post('/api/admin/signals').set(ADMIN).send({ pair: 'EURUSD', direction: 'buy', entryPrice: 1.08, stopLoss: 1.077, takeProfit: 1.0851 });
const premium = () => request(app).post('/api/admin/signals').set(ADMIN).send({ pair: 'XAUUSD', direction: 'sell', entryPrice: 2400, stopLoss: 2405, takeProfit: 2385, takeProfit2: 2375 });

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

describe('reward ratio', () => {
  it('measures the first target against the stop', () => {
    expect(rewardRatio({ entry_price: 2400, take_profit: 2385, stop_loss: 2405 })).toBe(3);
    expect(rewardRatio({ entry_price: 1, take_profit: 1, stop_loss: 1 })).toBe(null);
    expect(normalizeCode('ais-7kq3 9xpm-t4wd')).toBe('7KQ39XPMT4WD');
    expect(normalizeCode('nope')).toBe(null);
  });
});

describe('free vs code-locked signals', () => {
  it('shows free signals in full and hides levels of high-reward ones until they close', async () => {
    const agent = await subscriber('a@example.com');
    const f = (await free().expect(201)).body.signal;
    const p = (await premium().expect(201)).body.signal;
    expect(f).toMatchObject({ premium: false, rewardRatio: 1.7 });
    expect(p).toMatchObject({ premium: true, rewardRatio: 3 });

    const { body } = await agent.get('/api/me/signals').expect(200);
    const seenFree = body.signals.find((s) => s.id === f.id);
    const seenLocked = body.signals.find((s) => s.id === p.id);
    expect(seenFree.entryPrice).toBe(1.08);
    expect(seenLocked).toMatchObject({ locked: true, direction: null, pair: 'XAU/USD', rewardRatio: 3 });
    expect(seenLocked.entryPrice).toBeUndefined();
    expect(seenLocked.stopLoss).toBeUndefined();
    expect(JSON.stringify(seenLocked)).not.toContain('2385');

    await request(app).post(`/api/admin/signals/${p.id}/resolve`).set(ADMIN).send({ status: 'win', resultR: 3 }).expect(200);
    const closed = await agent.get('/api/me/signals?status=closed').expect(200);
    expect(closed.body.signals.find((s) => s.id === p.id)).toMatchObject({ entryPrice: 2400, takeProfit: 2385, direction: 'sell' });
  });

  it('never creates automatic trade requests for code-locked signals', async () => {
    const agent = await subscriber('b@example.com');
    await paperAccount(agent);
    expect((await premium().expect(201)).body.tradeRequests).toBe(0);
    expect((await free().expect(201)).body.tradeRequests).toBe(1);
  });
});

describe('personal trade codes', () => {
  it('gives each subscriber their own code; pasting it places the trade once', async () => {
    const a = await subscriber('a@example.com');
    const b = await subscriber('b@example.com');
    await paperAccount(a);
    await premium().expect(201);
    const ca = (await a.get('/api/trading/codes').expect(200)).body.codes[0];
    const cb = (await b.get('/api/trading/codes').expect(200)).body.codes[0];
    expect(ca.code).toMatch(/^AIS-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(ca.code).not.toBe(cb.code);
    // Same code on the next visit.
    expect((await a.get('/api/trading/codes')).body.codes[0].code).toBe(ca.code);

    const done = await a.post('/api/trading/codes/redeem').send({ code: ca.code.toLowerCase().replace(/-/g, ' ') }).expect(200);
    expect(done.body).toMatchObject({ status: 'executed', pair: 'XAU/USD' });
    const again = await a.post('/api/trading/codes/redeem').send({ code: ca.code }).expect(409);
    expect(again.body.error).toBe('CODE_USED');

    const trades = await a.get('/api/trading/requests').expect(200);
    expect(trades.body.requests[0]).toMatchObject({ status: 'executed', decidedVia: 'code', locked: true, entryPrice: null, stopLoss: null });
  });

  it("refuses someone else's code and records it for the admin", async () => {
    const owner = await subscriber('owner@example.com');
    const thief = await subscriber('thief@example.com');
    await paperAccount(thief);
    await premium().expect(201);
    const code = (await owner.get('/api/trading/codes')).body.codes[0].code;
    const r = await thief.post('/api/trading/codes/redeem').send({ code }).expect(403);
    expect(r.body.error).toBe('CODE_NOT_YOURS');
    expect((await thief.get('/api/trading/requests')).body.requests).toHaveLength(0);

    const users = await request(app).get('/api/admin/users').set(ADMIN).expect(200);
    expect(users.body.users.find((u) => u.email === 'owner@example.com').codeSharing.count).toBe(1);
    expect(users.body.users.find((u) => u.email === 'thief@example.com').codeSharing).toBe(null);
  });

  it('replaces the code after a device change and needs a broker', async () => {
    const a = await subscriber('a@example.com');
    await premium().expect(201);
    const first = (await a.get('/api/trading/codes')).body.codes[0].code;
    expect((await a.post('/api/trading/codes/redeem').send({ code: first }).expect(400)).body.error).toBe('NO_BROKER');
    // Move the plan to a new device: the old code stops working, a new one appears.
    const { rows } = await pool.query(`SELECT id FROM users WHERE email = 'a@example.com'`);
    await pool.query(`UPDATE devices SET revoked_at = now() WHERE user_id = $1`, [rows[0].id]);
    const fresh = request.agent(app);
    await fresh.post('/api/auth/login').send({ email: 'a@example.com', password: PASSWORD }).expect(200);
    await fresh.post('/api/devices/activate').expect(200);
    await paperAccount(fresh);
    const second = (await fresh.get('/api/trading/codes')).body.codes[0].code;
    expect(second).not.toBe(first);
    expect((await fresh.post('/api/trading/codes/redeem').send({ code: first }).expect(400)).body.error).toBe('INVALID_CODE');
    expect((await fresh.post('/api/trading/codes/redeem').send({ code: second }).expect(200)).body.status).toBe('executed');
  });

  it('rejects codes for closed signals and nonsense', async () => {
    const a = await subscriber('a@example.com');
    await paperAccount(a);
    const p = (await premium().expect(201)).body.signal;
    const code = (await a.get('/api/trading/codes')).body.codes[0].code;
    await request(app).post(`/api/admin/signals/${p.id}/resolve`).set(ADMIN).send({ status: 'loss' }).expect(200);
    expect((await a.post('/api/trading/codes/redeem').send({ code }).expect(409)).body.error).toBe('SIGNAL_CLOSED');
    expect((await a.post('/api/trading/codes/redeem').send({ code: 'hello' }).expect(400)).body.error).toBe('INVALID_CODE');
  });
});

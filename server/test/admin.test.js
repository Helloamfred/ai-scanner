import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';

const app = createApp();
const PASSWORD = 'correct-horse-battery';

async function verified(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  const res = await agent.post('/api/auth/verify').send({ code }).expect(200);
  return { agent, access: res.body };
}
async function subscriber(email) {
  const { agent } = await verified(email);
  await agent.post('/api/billing/mock/pay').send({ plan: 'quarterly' }).expect(200);
  await agent.post('/api/devices/activate').expect(200);
  return agent;
}
const desk = (over = {}) => ({
  deskId: 'frxEURUSD-1',
  symbol: 'frxEURUSD',
  pair: 'EUR/USD',
  direction: 'buy',
  entry: 1.0832,
  stopLoss: 1.08,
  targets: [1.088, 1.093, 1.098],
  timeframe: '15m',
  score: 86,
  setup: 'EMA 20/50 cross + confirmation',
  ...over,
});

beforeAll(async () => {
  await runMigrations({ log: false });
});
beforeEach(async () => {
  outbox.length = 0;
  await pool.query('TRUNCATE users, auth_events, signals, desk_state RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await pool.end();
});

describe('Admin role', () => {
  it('promotes ADMIN_EMAILS once verified, and admins skip the paywall', async () => {
    const { agent, access } = await verified('boss@example.com');
    expect(access).toMatchObject({ next: 'admin', user: { role: 'admin' } });
    await agent.get('/api/admin/overview').expect(200);
  });

  it('keeps regular users out of the admin API', async () => {
    const agent = await subscriber('user@example.com');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body).toMatchObject({ next: 'dashboard', user: { role: 'user' } });
    await agent.get('/api/admin/overview').expect(403);
    await agent.get('/api/admin/desk/state').expect(403);
    await request(app).get('/api/admin/users').expect(401);
  });

  it('lets the API key reach the signal routes but not session-only desk routes', async () => {
    await request(app).get('/api/admin/signals').set('x-admin-key', 'test-admin-key').expect(200);
    await request(app).get('/api/admin/desk/state').set('x-admin-key', 'test-admin-key').expect(403);
  });
});

describe('Subscribers', () => {
  it('lists, extends, cancels, resets the device and changes roles', async () => {
    const { agent: admin } = await verified('boss@example.com');
    const user = await subscriber('member@example.com');
    const list = await admin.get('/api/admin/users?filter=active&q=member').expect(200);
    expect(list.body.users).toHaveLength(1);
    const u = list.body.users[0];
    expect(u).toMatchObject({ email: 'member@example.com', subscription: { active: true, plan: 'quarterly' }, device: expect.any(String) });

    const before = new Date(u.subscription.currentPeriodEnd).getTime();
    const ext = await admin.post(`/api/admin/users/${u.id}/extend`).send({ days: 30 }).expect(200);
    expect(new Date(ext.body.user.subscription.currentPeriodEnd).getTime() - before).toBeGreaterThan(29 * 86400000);
    expect(ext.body.user.subscription.provider).toBe('admin');

    const reset = await admin.post(`/api/admin/users/${u.id}/reset-device`).expect(200);
    expect(reset.body.user.device).toBeNull();
    expect((await user.get('/api/auth/me')).body.next).toBe('activate');

    const cancelled = await admin.post(`/api/admin/users/${u.id}/cancel`).expect(200);
    expect(cancelled.body.user.subscription.active).toBe(false);
    expect((await user.get('/api/auth/me')).body.next).toBe('plans');

    await admin.post(`/api/admin/users/${u.id}/role`).send({ role: 'admin' }).expect(200);
    expect((await user.get('/api/auth/me')).body.next).toBe('admin');
    const detail = await admin.get(`/api/admin/users/${u.id}`).expect(200);
    expect(detail.body.events.map((e) => e.type)).toEqual(expect.arrayContaining(['plan_extended', 'device_reset', 'made_admin']));
  });

  it("won't let an admin remove their own access", async () => {
    const { agent: admin, access } = await verified('boss@example.com');
    await admin.post(`/api/admin/users/${access.user.id}/role`).send({ role: 'user' }).expect(400);
  });
});

describe('Desk', () => {
  it('saves shared and personal state; personal values are encrypted at rest', async () => {
    const { agent: admin } = await verified('boss@example.com');
    await admin
      .put('/api/admin/desk/state')
      .send({ values: { dtd_strategy_v3: { minScore: 80, rules: [] }, dtd_cfg: { apiKey: 'sk-ant-secret' } } })
      .expect(200);
    await admin.put('/api/admin/desk/state').send({ values: { not_a_key: 1 } }).expect(400);
    const st = await admin.get('/api/admin/desk/state').expect(200);
    expect(st.body.global.dtd_strategy_v3.minScore).toBe(80);
    expect(st.body.mine.dtd_cfg.apiKey).toBe('sk-ant-secret');
    const raw = await pool.query(`SELECT sealed, value FROM desk_state WHERE key = 'dtd_cfg'`);
    expect(raw.rows[0].value).toBeNull();
    expect(raw.rows[0].sealed).not.toContain('sk-ant-secret');
  });

  it('gives the auto-scan lease to one device at a time', async () => {
    const { agent: admin } = await verified('boss@example.com');
    const a = await admin.post('/api/admin/desk/lease').send({ deviceId: 'laptop', label: 'Chrome on Mac' }).expect(200);
    expect(a.body.mine).toBe(true);
    const b = await admin.post('/api/admin/desk/lease').send({ deviceId: 'phone', label: 'Safari on iPhone' }).expect(200);
    expect(b.body).toMatchObject({ mine: false, holder: { label: 'Chrome on Mac' } });
    const take = await admin.post('/api/admin/desk/lease').send({ deviceId: 'phone', label: 'Safari on iPhone', take: true }).expect(200);
    expect(take.body.mine).toBe(true);
    await admin.post('/api/admin/desk/lease').send({ deviceId: 'phone', release: true }).expect(200);
    expect((await admin.post('/api/admin/desk/lease').send({ deviceId: 'laptop' })).body.mine).toBe(true);
  });

  it('publishes desk signals to subscribers, threads updates and closes them', async () => {
    const { agent: admin } = await verified('boss@example.com');
    const user = await subscriber('member@example.com');
    const pub = await admin.post('/api/admin/desk/signals').send(desk()).expect(201);
    expect(pub.body.signal).toMatchObject({ pair: 'EUR/USD', symbol: 'frxEURUSD', targets: [1.088, 1.093, 1.098], confidence: 0.86, status: 'open' });
    // Re-sending the same desk signal is harmless; a second open EUR/USD from another device is refused.
    expect((await admin.post('/api/admin/desk/signals').send(desk()).expect(200)).body.created).toBe(false);
    await admin.post('/api/admin/desk/signals').send(desk({ deskId: 'frxEURUSD-2', direction: 'sell' })).expect(409);
    // Synthetic indices have names, not pairs.
    await admin.post('/api/admin/desk/signals').send(desk({ deskId: 'R_75-1', symbol: 'R_75', pair: 'Volatility 75 Index', entry: 5000, stopLoss: 4900, targets: [5100, 5200, 5300] })).expect(201);

    const open = await user.get('/api/me/signals?status=open').expect(200);
    expect(open.body.signals.find((s) => s.pair === 'EUR/USD')).toMatchObject({ targets: [1.088, 1.093, 1.098], tpHit: 0 });

    const up = await admin.post('/api/admin/desk/signals/desk:frxEURUSD-1/update').send({ tpHit: 1, stopLoss: 1.0832 }).expect(200);
    expect(up.body.signal).toMatchObject({ tpHit: 1, stopLoss: 1.0832 });
    const closed = await admin.post('/api/admin/desk/signals/desk:frxEURUSD-1/close').send({ resultR: 0, reason: 'Breakeven after TP1', closePrice: 1.0832 }).expect(200);
    expect(closed.body.signal).toMatchObject({ status: 'breakeven', resultR: 0, closeReason: 'Breakeven after TP1' });
    await admin.post('/api/admin/desk/signals/R_75-1/close').expect(404); // ids are desk:<id>
    const won = await admin.post('/api/admin/desk/signals/desk:R_75-1/close').send({ resultR: 2.5, resultPips: 250 }).expect(200);
    expect(won.body.signal.status).toBe('win');

    const tr = await request(app).get('/api/public/track-record').expect(200);
    expect(tr.body.summary).toMatchObject({ wins: 1, losses: 0, expired: 1 });
  });
});

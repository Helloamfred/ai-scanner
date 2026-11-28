import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';

const app = createApp();
const ADMIN = { 'x-admin-key': 'test-admin-key' };
const PASSWORD = 'correct-horse-battery';

async function subscriber(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  await agent.post('/api/billing/mock/pay').send({ plan: 'yearly' }).expect(200);
  await agent.post('/api/devices/activate').expect(200);
  return agent;
}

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

describe('My subscription', () => {
  it('shows the stat strip, open and closed signals, payments and activity', async () => {
    const agent = await subscriber('me@example.com');
    for (const [id, dir] of [['a', 'buy'], ['b', 'sell'], ['c', 'buy']]) {
      await request(app).post('/api/admin/signals').set(ADMIN).send({ externalId: id, pair: 'EURUSD', direction: dir }).expect(201);
    }
    await request(app).post('/api/admin/signals/a/resolve').set(ADMIN).send({ status: 'win' }).expect(200);
    await request(app).post('/api/admin/signals/b/resolve').set(ADMIN).send({ status: 'loss' }).expect(200);

    const o = (await agent.get('/api/me/overview').expect(200)).body;
    expect(o.plan).toMatchObject({ name: 'yearly', provider: 'mock', daysLeft: 365, periodDays: 365 });
    expect(o.last30).toMatchObject({ sent: 3, open: 1, wins: 1, losses: 1, winRate: 50 });
    expect(o.channels).toEqual({ joined: 0, linked: 0 });

    expect((await agent.get('/api/me/signals').expect(200)).body.signals).toHaveLength(1);
    const closed = (await agent.get('/api/me/signals?status=closed').expect(200)).body.signals;
    expect(closed.map((s) => s.status).sort()).toEqual(['loss', 'win']);

    const pay = (await agent.get('/api/me/payments').expect(200)).body.payments;
    expect(pay[0]).toMatchObject({ provider: 'mock', plan: 'yearly', status: 'paid' });

    const types = (await agent.get('/api/me/activity').expect(200)).body.events.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['signup', 'email_verified', 'payment_mock', 'device_activated']));
  });

  it('changes the password and can sign out other sessions', async () => {
    const agent = await subscriber('pw@example.com');
    const other = request.agent(app);
    await other.post('/api/auth/login').send({ email: 'pw@example.com', password: PASSWORD }).expect(200);

    await agent.post('/api/me/password').send({ currentPassword: 'nope-nope-nope', newPassword: 'another-good-one' }).expect(400);
    await agent.post('/api/me/password').send({ currentPassword: PASSWORD, newPassword: 'another-good-one' }).expect(200);
    expect((await other.get('/api/auth/me')).body.user).toBeNull(); // other session signed out
    expect((await agent.get('/api/auth/me')).body.user.email).toBe('pw@example.com'); // this one kept

    const third = request.agent(app);
    await third.post('/api/auth/login').send({ email: 'pw@example.com', password: 'another-good-one' }).expect(200);
    const r = await agent.post('/api/me/sign-out-others').expect(200);
    expect(r.body.signedOut).toBe(1);
    expect((await third.get('/api/auth/me')).body.user).toBeNull();
  });

  it('keeps the account area private', async () => {
    await request(app).get('/api/me/overview').expect(401);
    await request(app).get('/api/me/payments').expect(401);
  });
});

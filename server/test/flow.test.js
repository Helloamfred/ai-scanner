import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';

const app = createApp();
const PASSWORD = 'correct-horse-battery';
const UA_LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';
const UA_PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';

function lastEmailTo(email) {
  const mail = [...outbox].reverse().find((m) => m.to === email);
  if (!mail) throw new Error(`no email to ${email}`);
  return mail;
}
const codeFor = (email) => lastEmailTo(email).text.match(/\b(\d{6})\b/)[1];

async function signUpVerifiedAndPaid(email, ua = UA_LAPTOP) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').set('User-Agent', ua).send({ email, password: PASSWORD }).expect(201);
  await agent.post('/api/auth/verify').set('User-Agent', ua).send({ code: codeFor(email) }).expect(200);
  await agent.post('/api/billing/mock/pay').set('User-Agent', ua).send({ plan: 'quarterly' }).expect(200);
  return agent;
}

beforeAll(async () => {
  await runMigrations({ log: false });
});

beforeEach(async () => {
  outbox.length = 0;
  await pool.query('TRUNCATE users, auth_events RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await pool.end();
});

describe('sign up and verify', () => {
  it('requires a verified email before anything else', async () => {
    const agent = request.agent(app);
    const signup = await agent.post('/api/auth/signup').send({ email: 'Ana@Example.com', password: PASSWORD }).expect(201);
    expect(signup.body.user.email).toBe('ana@example.com');
    expect(signup.body.next).toBe('verify');

    await agent.post('/api/auth/verify').send({ code: '000000' === codeFor('ana@example.com') ? '111111' : '000000' }).expect(400);
    const verified = await agent.post('/api/auth/verify').send({ code: codeFor('ana@example.com') }).expect(200);
    expect(verified.body.user.emailVerified).toBe(true);
    expect(verified.body.next).toBe('plans');
  });

  it('blocks a duplicate email and weak passwords', async () => {
    await request(app).post('/api/auth/signup').send({ email: 'dup@example.com', password: PASSWORD }).expect(201);
    const dup = await request(app).post('/api/auth/signup').send({ email: 'DUP@example.com', password: PASSWORD }).expect(409);
    expect(dup.body.error).toBe('EMAIL_TAKEN');
    await request(app).post('/api/auth/signup').send({ email: 'weak@example.com', password: 'short' }).expect(400);
  });

  it('locks the code after too many wrong tries', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/signup').send({ email: 'lock@example.com', password: PASSWORD }).expect(201);
    const right = codeFor('lock@example.com');
    const wrong = right === '123456' ? '654321' : '123456';
    for (let i = 0; i < 4; i++) await agent.post('/api/auth/verify').send({ code: wrong }).expect(400);
    await agent.post('/api/auth/verify').send({ code: wrong }).expect(429);
    await agent.post('/api/auth/verify').send({ code: right }).expect(429);
  });
});

describe('login', () => {
  it('saves a session and rejects wrong passwords', async () => {
    await request(app).post('/api/auth/signup').send({ email: 'bo@example.com', password: PASSWORD }).expect(201);
    const bad = await request(app).post('/api/auth/login').send({ email: 'bo@example.com', password: 'nope-nope-nope' }).expect(401);
    expect(bad.body.error).toBe('INVALID_CREDENTIALS');

    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: 'BO@example.com', password: PASSWORD }).expect(200);
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.email).toBe('bo@example.com');

    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM sessions`);
    expect(rows[0].n).toBe(2); // one from signup, one from login

    await agent.post('/api/auth/logout').expect(200);
    const after = await agent.get('/api/auth/me').expect(200);
    expect(after.body.user).toBeNull();
  });

  it('resets a password with the emailed link and signs out old sessions', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/signup').send({ email: 'cy@example.com', password: PASSWORD }).expect(201);
    await request(app).post('/api/auth/forgot-password').send({ email: 'cy@example.com' }).expect(200);
    const token = decodeURIComponent(lastEmailTo('cy@example.com').text.match(/token=(\S+)/)[1]);

    await request(app).post('/api/auth/reset-password').send({ token, password: 'brand-new-password' }).expect(200);
    await request(app).post('/api/auth/reset-password').send({ token, password: 'another-password' }).expect(400);
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();
    await request(app).post('/api/auth/login').send({ email: 'cy@example.com', password: 'brand-new-password' }).expect(200);
  });
});

describe('subscription and one-device lock', () => {
  it('keeps the dashboard locked until paid and activated', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/signup').send({ email: 'di@example.com', password: PASSWORD }).expect(201);
    await agent.get('/api/scanner/pairs').expect(403); // not verified
    await agent.post('/api/auth/verify').send({ code: codeFor('di@example.com') }).expect(200);
    const unpaid = await agent.get('/api/scanner/pairs').expect(402);
    expect(unpaid.body.error).toBe('SUBSCRIPTION_REQUIRED');

    const paid = await agent.post('/api/billing/mock/pay').send({ plan: 'yearly' }).expect(200);
    expect(paid.body.payment.status).toBe('paid');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.next).toBe('activate');
    await agent.get('/api/scanner/pairs').expect(403);

    const activated = await agent.post('/api/devices/activate').set('User-Agent', UA_LAPTOP).expect(200);
    expect(activated.body.next).toBe('dashboard');
    expect(activated.body.device.label).toBe('Chrome on Windows');
    await agent.get('/api/scanner/pairs').expect(200);
  });

  it('blocks the same account on a second device', async () => {
    const laptop = await signUpVerifiedAndPaid('ed@example.com');
    await laptop.post('/api/devices/activate').expect(200);

    const phone = request.agent(app);
    const login = await phone.post('/api/auth/login').set('User-Agent', UA_PHONE).send({ email: 'ed@example.com', password: PASSWORD }).expect(200);
    expect(login.body.next).toBe('device-blocked');
    expect(login.body.device.label).toBe('Chrome on Windows');

    const blocked = await phone.get('/api/scanner/pairs').expect(403);
    expect(blocked.body.error).toBe('DEVICE_LIMIT');
    const steal = await phone.post('/api/devices/activate').expect(409);
    expect(steal.body.error).toBe('DEVICE_LIMIT');

    await laptop.get('/api/scanner/pairs').expect(200);
  });

  it('moves the subscription when switching devices and signs the old one out', async () => {
    const laptop = await signUpVerifiedAndPaid('fay@example.com');
    await laptop.post('/api/devices/activate').expect(200);

    const phone = request.agent(app);
    await phone.post('/api/auth/login').set('User-Agent', UA_PHONE).send({ email: 'fay@example.com', password: PASSWORD }).expect(200);
    const switched = await phone.post('/api/devices/switch').set('User-Agent', UA_PHONE).expect(200);
    expect(switched.body.next).toBe('dashboard');
    expect(switched.body.device.label).toBe('Safari on iPhone');
    await phone.get('/api/scanner/pairs').expect(200);

    await laptop.get('/api/scanner/pairs').expect(401); // its session was revoked
    expect(lastEmailTo('fay@example.com').subject).toMatch(/new device/);
  });

  it('limits how often devices can be switched', async () => {
    const first = await signUpVerifiedAndPaid('gus@example.com');
    await first.post('/api/devices/activate').expect(200);
    for (let i = 0; i < 2; i++) {
      const next = request.agent(app);
      await next.post('/api/auth/login').send({ email: 'gus@example.com', password: PASSWORD }).expect(200);
      await next.post('/api/devices/switch').expect(200);
    }
    const third = request.agent(app);
    await third.post('/api/auth/login').send({ email: 'gus@example.com', password: PASSWORD }).expect(200);
    const limited = await third.post('/api/devices/switch').expect(429);
    expect(limited.body.error).toBe('SWITCH_LIMIT');
  });
});

describe('security', () => {
  it('rejects state-changing requests from another site', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'x@example.com', password: PASSWORD })
      .expect(403);
    expect(res.body.error).toBe('BAD_ORIGIN');
  });

  it('only stores hashes of session tokens', async () => {
    const res = await request(app).post('/api/auth/signup').send({ email: 'hal@example.com', password: PASSWORD }).expect(201);
    const sid = res.headers['set-cookie'].find((c) => c.startsWith('sid=')).split(';')[0].slice(4);
    const { rows } = await pool.query(`SELECT token_hash FROM sessions`);
    expect(rows[0].token_hash).not.toBe(sid);
    expect(rows[0].token_hash).toMatch(/^[a-f0-9]{64}$/);
  });
});

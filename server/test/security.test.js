import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';
import { smsOutbox } from '../src/services/sms.js';
import { base32Decode, codeAt, currentStep } from '../src/services/totp.js';
import { randomToken, sha256 } from '../src/lib/util.js';

const app = createApp();
const PASSWORD = 'correct-horse-battery';

async function verified(email, agent = request.agent(app)) {
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  return agent;
}
const secretOf = (s) => s.replace(/\s/g, '');
const totpNow = (secret, offset = 0) => codeAt(secret, currentStep() + offset);

beforeAll(async () => {
  await runMigrations({ log: false });
});
beforeEach(async () => {
  outbox.length = 0;
  smsOutbox.length = 0;
  await pool.query('TRUNCATE users, auth_events RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await pool.end();
});

describe('authenticator app', () => {
  it('sets up with the first code, then asks for a code at the next sign-in', async () => {
    const agent = await verified('totp@example.com');
    const setup = (await agent.post('/api/security/totp/setup').expect(200)).body;
    expect(setup.otpauthUrl).toMatch(/^otpauth:\/\/totp\/AI%20Scanner/);
    const secret = secretOf(setup.secret);
    expect(base32Decode(secret)).toHaveLength(20);
    await agent.post('/api/security/totp/enable').send({ code: '000000' }).expect(400);
    const on = (await agent.post('/api/security/totp/enable').send({ code: totpNow(secret) }).expect(200)).body;
    expect(on.totp).toBe(true);
    expect(on.backupCodes).toHaveLength(10);

    const fresh = request.agent(app);
    const login = (await fresh.post('/api/auth/login').send({ email: 'totp@example.com', password: PASSWORD }).expect(200)).body;
    expect(login).toMatchObject({ user: null, next: 'two-factor', pending: { step: '2fa', methods: { totp: true } } });
    await fresh.get('/api/me/overview').expect(401); // half signed in can't do anything
    await fresh.post('/api/auth/two-factor').send({ method: 'totp', code: '123456' }).expect(400);
    // The code just used to switch it on can't be replayed; the next one works.
    const ok = (await fresh.post('/api/auth/two-factor').send({ method: 'totp', code: totpNow(secret, 1), remember: true }).expect(200)).body;
    expect(ok.user.email).toBe('totp@example.com');

    // Remembered: this browser skips the code next time.
    await fresh.post('/api/auth/logout').expect(200);
    const again = (await fresh.post('/api/auth/login').send({ email: 'totp@example.com', password: PASSWORD }).expect(200)).body;
    expect(again.user?.email).toBe('totp@example.com');
  });

  it('accepts each backup code once, and five wrong codes end the attempt', async () => {
    const agent = await verified('backup@example.com');
    const secret = secretOf((await agent.post('/api/security/totp/setup')).body.secret);
    const { backupCodes } = (await agent.post('/api/security/totp/enable').send({ code: totpNow(secret) })).body;

    const a = request.agent(app);
    await a.post('/api/auth/login').send({ email: 'backup@example.com', password: PASSWORD }).expect(200);
    await a.post('/api/auth/two-factor').send({ method: 'backup', code: backupCodes[0].toLowerCase() }).expect(200);
    const b = request.agent(app);
    await b.post('/api/auth/login').send({ email: 'backup@example.com', password: PASSWORD }).expect(200);
    await b.post('/api/auth/two-factor').send({ method: 'backup', code: backupCodes[0] }).expect(400);
    for (let i = 0; i < 3; i++) await b.post('/api/auth/two-factor').send({ method: 'totp', code: '000000' }).expect(400);
    await b.post('/api/auth/two-factor').send({ method: 'totp', code: '000000' }).expect(429);
    expect((await b.get('/api/auth/me')).body.next).toBe('login');
  });

  it('needs the password to switch it off', async () => {
    const agent = await verified('off@example.com');
    const secret = secretOf((await agent.post('/api/security/totp/setup')).body.secret);
    await agent.post('/api/security/totp/enable').send({ code: totpNow(secret) }).expect(200);
    await agent.post('/api/security/disable').send({ method: 'totp', password: 'wrong-password-1' }).expect(400);
    const off = (await agent.post('/api/security/disable').send({ method: 'totp', password: PASSWORD }).expect(200)).body;
    expect(off).toMatchObject({ totp: false, backupLeft: 0 });
  });
});

describe('text-message codes', () => {
  it('confirms the phone, then texts a code at sign-in', async () => {
    const agent = await verified('sms@example.com');
    await agent.post('/api/security/phone').send({ phone: '12345' }).expect(400);
    expect((await agent.post('/api/security/phone').send({ phone: '0712 345 678' }).expect(200)).body.phone).toBe('+254 ••• 678');
    const setCode = smsOutbox.at(-1).text.match(/\d{6}/)[0];
    expect(smsOutbox.at(-1).to).toBe('+254712345678');
    const on = (await agent.post('/api/security/phone/verify').send({ code: setCode }).expect(200)).body;
    expect(on).toMatchObject({ sms: true, phoneVerified: true });

    const fresh = request.agent(app);
    const login = (await fresh.post('/api/auth/login').send({ email: 'sms@example.com', password: PASSWORD })).body;
    expect(login.pending.methods).toMatchObject({ sms: true, phone: '+254 ••• 678' });
    await fresh.post('/api/auth/two-factor/sms').expect(200);
    const code = smsOutbox.at(-1).text.match(/\d{6}/)[0];
    await fresh.post('/api/auth/two-factor').send({ method: 'sms', code: code === '000000' ? '111111' : '000000' }).expect(400);
    const ok = (await fresh.post('/api/auth/two-factor').send({ method: 'sms', code }).expect(200)).body;
    expect(ok.user.email).toBe('sms@example.com');
  });
});

describe('confirm sign-in email (Google / Facebook / Apple on a new browser)', () => {
  async function pendingEmailSession(email) {
    await verified(email);
    const { rows } = await pool.query(`SELECT id FROM users WHERE email = $1`, [email]);
    const token = randomToken(32);
    await pool.query(`INSERT INTO sessions (user_id, token_hash, expires_at, pending) VALUES ($1, $2, now() + interval '30 minutes', 'email')`, [rows[0].id, sha256(token)]);
    const agent = request.agent(app);
    agent.set('Cookie', `sid=${token}`);
    return agent;
  }

  it('signs in with the emailed code', async () => {
    const agent = await pendingEmailSession('code@example.com');
    expect((await agent.get('/api/auth/me')).body).toMatchObject({ next: 'confirm-login', pending: { step: 'email', email: 'co••@example.com' } });
    await agent.post('/api/auth/confirm-login/resend').expect(200);
    await agent.post('/api/auth/confirm-login/resend').expect(429);
    const mail = outbox.at(-1);
    expect(mail.text).toMatch(/\/login\/confirm\?t=/);
    await agent.post('/api/auth/confirm-login').send({ code: '000000' }).expect(400);
    const ok = (await agent.post('/api/auth/confirm-login').send({ code: mail.subject.match(/\d{6}/)[0] }).expect(200)).body;
    expect(ok.user.email).toBe('code@example.com');
  });

  it('signs in when the button is pressed on another device (a POST, so link scanners do nothing)', async () => {
    const agent = await pendingEmailSession('link@example.com');
    await agent.post('/api/auth/confirm-login/resend').expect(200);
    const token = decodeURIComponent(outbox.at(-1).text.match(/\?t=([^\s]+)/)[1]);
    const phone = request(app);
    const r = (await phone.post('/api/auth/confirm-login/link').send({ token }).expect(200)).body;
    expect(r).toMatchObject({ confirmed: true, sameBrowser: false, next: 'done' });
    expect((await agent.get('/api/auth/me')).body.user.email).toBe('link@example.com');
    await phone.post('/api/auth/confirm-login/link').send({ token }).expect(400); // single use
  });
});

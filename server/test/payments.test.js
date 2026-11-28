import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { runMigrations } from '../src/migrate.js';
import { outbox } from '../src/services/email.js';
import { signIpn } from '../src/services/crypto.js';

const app = createApp();
const PASSWORD = 'correct-horse-battery';
const DAY = 24 * 60 * 60 * 1000;

// ---- Fake Safaricom + NOWPayments ------------------------------------------
const fake = {};
function resetFake() {
  fake.stkRequests = [];
  fake.stkQuery = { status: 500, body: { errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' } };
  fake.npCreates = [];
  fake.npStatus = null;
  fake.nextCheckoutId = 1;
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

vi.stubGlobal(
  'fetch',
  vi.fn(async (url, opts = {}) => {
    const u = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (u.includes('/oauth/v1/generate')) return json({ access_token: 'fake-token', expires_in: '3599' });
    if (u.includes('/mpesa/stkpush/v1/processrequest')) {
      fake.stkRequests.push(body);
      return json({ MerchantRequestID: 'm-1', CheckoutRequestID: `ws_CO_${fake.nextCheckoutId++}`, ResponseCode: '0', ResponseDescription: 'Success' });
    }
    if (u.includes('/mpesa/stkpushquery/v1/query')) return json(fake.stkQuery.body, fake.stkQuery.status);
    if (u.endsWith('/v1/payment') && opts.method === 'POST') {
      fake.npCreates.push(body);
      return json({
        payment_id: 5000 + fake.npCreates.length,
        payment_status: 'waiting',
        pay_address: `TAddr${fake.npCreates.length}`,
        pay_amount: 40.123456,
        pay_currency: body.pay_currency,
        price_amount: body.price_amount,
        price_currency: 'usd',
        order_id: body.order_id,
        expiration_estimate_date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });
    }
    if (/\/v1\/payment\/\d+$/.test(u)) return json(fake.npStatus);
    throw new Error(`Unexpected fetch in test: ${u}`);
  }),
);

// ---- Helpers ----------------------------------------------------------------
async function verifiedUser(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  return agent;
}

function stkCallback(checkoutId, { resultCode = 0, amount = 1500 } = {}) {
  const cb = { MerchantRequestID: 'm-1', CheckoutRequestID: checkoutId, ResultCode: resultCode, ResultDesc: resultCode === 0 ? 'Success' : 'Cancelled' };
  if (resultCode === 0) {
    cb.CallbackMetadata = {
      Item: [
        { Name: 'Amount', Value: amount },
        { Name: 'MpesaReceiptNumber', Value: 'TKA1B2C3D4' },
        { Name: 'PhoneNumber', Value: 254712345678 },
      ],
    };
  }
  return { Body: { stkCallback: cb } };
}

const daysFromNow = (date) => Math.round((new Date(date).getTime() - Date.now()) / DAY);

beforeAll(async () => {
  await runMigrations({ log: false });
});
beforeEach(async () => {
  resetFake();
  outbox.length = 0;
  await pool.query('TRUNCATE users, auth_events RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await pool.end();
});

// ---- Tests ------------------------------------------------------------------
describe('billing config', () => {
  it('lists quarterly and yearly plans and the enabled methods', async () => {
    const res = await request(app).get('/api/billing/config').expect(200);
    expect(res.body.plans.quarterly).toEqual({ days: 90, usd: 12, kes: 1500 });
    expect(res.body.plans.yearly).toEqual({ days: 365, usd: 40, kes: 5000 });
    expect(res.body.methods).toMatchObject({ stripe: false, mpesa: true, crypto: true, mock: true });
  });

  it('rejects card checkout when Stripe is not configured, and unknown plans', async () => {
    const agent = await verifiedUser('a@example.com');
    await agent.post('/api/billing/stripe/checkout').send({ plan: 'quarterly' }).expect(503);
    await agent.post('/api/billing/mock/pay').send({ plan: 'monthly' }).expect(400);
  });
});

describe('M-Pesa', () => {
  it('sends an STK push and activates the plan when Safaricom confirms', async () => {
    const agent = await verifiedUser('mp@example.com');
    await agent.post('/api/billing/mpesa/stk').send({ plan: 'quarterly', phone: 'abc' }).expect(400);

    const res = await agent.post('/api/billing/mpesa/stk').send({ plan: 'quarterly', phone: '0712 345 678' }).expect(201);
    expect(res.body.payment.status).toBe('pending');
    const sent = fake.stkRequests[0];
    expect(sent.PartyA).toBe('254712345678');
    expect(sent.Amount).toBe(1500);
    expect(sent.CallBackURL).toMatch(/\/api\/billing\/mpesa\/callback\/test-callback-token$/);
    expect(sent.Timestamp).toMatch(/^\d{14}$/);

    // Wrong token: ignored.
    await request(app).post('/api/billing/mpesa/callback/wrong').send(stkCallback('ws_CO_1')).expect(404);

    fake.stkQuery = { status: 200, body: { ResultCode: '0', ResultDesc: 'The service request is processed successfully.' } };
    const ack = await request(app).post('/api/billing/mpesa/callback/test-callback-token').send(stkCallback('ws_CO_1')).expect(200);
    expect(ack.body.ResultCode).toBe(0);

    const status = await agent.get(`/api/billing/payments/${res.body.payment.id}`).expect(200);
    expect(status.body.payment.status).toBe('paid');
    expect(status.body.payment.receipt).toBe('TKA1B2C3D4');

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.next).toBe('activate');
    expect(me.body.subscription.provider).toBe('mpesa');
    expect(me.body.subscription.plan).toBe('quarterly');
    expect(daysFromNow(me.body.subscription.currentPeriodEnd)).toBe(90);

    // A repeated callback doesn't add time twice.
    await request(app).post('/api/billing/mpesa/callback/test-callback-token').send(stkCallback('ws_CO_1')).expect(200);
    const again = await agent.get('/api/auth/me');
    expect(daysFromNow(again.body.subscription.currentPeriodEnd)).toBe(90);
  });

  it('does not trust a "success" callback that Daraja does not confirm', async () => {
    const agent = await verifiedUser('forge@example.com');
    const res = await agent.post('/api/billing/mpesa/stk').send({ plan: 'yearly', phone: '254712345678' }).expect(201);
    fake.stkQuery = { status: 200, body: { ResultCode: '1032', ResultDesc: 'Request cancelled by user' } };
    await request(app).post('/api/billing/mpesa/callback/test-callback-token').send(stkCallback('ws_CO_1', { amount: 5000 })).expect(200);
    const status = await agent.get(`/api/billing/payments/${res.body.payment.id}`);
    expect(status.body.payment.status).toBe('failed');
    expect((await agent.get('/api/auth/me')).body.next).toBe('plans');
  });

  it('rejects an underpaid amount', async () => {
    const agent = await verifiedUser('under@example.com');
    const res = await agent.post('/api/billing/mpesa/stk').send({ plan: 'yearly', phone: '0712345678' }).expect(201);
    fake.stkQuery = { status: 200, body: { ResultCode: '0' } };
    await request(app).post('/api/billing/mpesa/callback/test-callback-token').send(stkCallback('ws_CO_1', { amount: 10 })).expect(200);
    const status = await agent.get(`/api/billing/payments/${res.body.payment.id}`);
    expect(status.body.payment.status).toBe('failed');
    expect(status.body.payment.providerStatus).toBe('amount_mismatch');
  });

  it('finds out the result by polling when no callback arrives', async () => {
    const agent = await verifiedUser('poll@example.com');
    const res = await agent.post('/api/billing/mpesa/stk').send({ plan: 'quarterly', phone: '0712345678' }).expect(201);
    const id = res.body.payment.id;
    await pool.query(`UPDATE payments SET created_at = now() - interval '20 seconds' WHERE id = $1`, [id]);

    // Still on the PIN screen.
    expect((await agent.get(`/api/billing/payments/${id}`)).body.payment.status).toBe('pending');

    await pool.query(`UPDATE payments SET last_checked_at = now() - interval '10 seconds' WHERE id = $1`, [id]);
    fake.stkQuery = { status: 200, body: { ResultCode: '1032', ResultDesc: 'Request cancelled by user' } };
    const done = await agent.get(`/api/billing/payments/${id}`);
    expect(done.body.payment.status).toBe('failed');
    expect(done.body.payment.providerStatus).toBe('1032');
  });

  it('adds paid time on top when renewing early', async () => {
    const agent = await verifiedUser('renew@example.com');
    const res = await agent.post('/api/billing/mpesa/stk').send({ plan: 'quarterly', phone: '0712345678' }).expect(201);
    fake.stkQuery = { status: 200, body: { ResultCode: '0' } };
    await request(app).post('/api/billing/mpesa/callback/test-callback-token').send(stkCallback('ws_CO_1')).expect(200);
    expect((await agent.get(`/api/billing/payments/${res.body.payment.id}`)).body.payment.status).toBe('paid');
    expect((await agent.get('/api/auth/me')).body.subscription.canExtend).toBe(true);

    await agent.post('/api/billing/mock/pay').send({ plan: 'yearly' }).expect(200);
    const me = await agent.get('/api/auth/me');
    expect(daysFromNow(me.body.subscription.currentPeriodEnd)).toBe(90 + 365);
  });
});

describe('Crypto deposits', () => {
  it('creates a deposit address and activates once NOWPayments confirms (signed IPN)', async () => {
    const agent = await verifiedUser('cr@example.com');
    await agent.post('/api/billing/crypto/payment').send({ plan: 'yearly', currency: 'doge' }).expect(400);

    const res = await agent.post('/api/billing/crypto/payment').send({ plan: 'yearly', currency: 'usdttrc20' }).expect(201);
    const p = res.body.payment;
    expect(p.payAddress).toBe('TAddr1');
    expect(p.payAmount).toBe('40.123456');
    expect(fake.npCreates[0]).toMatchObject({ price_amount: 40, price_currency: 'usd', pay_currency: 'usdttrc20', order_id: p.id });
    expect(fake.npCreates[0].ipn_callback_url).toMatch(/\/api\/billing\/crypto\/ipn$/);

    // Clicking again reuses the same open address.
    const again = await agent.post('/api/billing/crypto/payment').send({ plan: 'yearly', currency: 'usdttrc20' }).expect(200);
    expect(again.body.payment.id).toBe(p.id);
    expect(fake.npCreates).toHaveLength(1);

    const ipn = (status, extra = {}) => ({
      payment_id: 5001,
      payment_status: status,
      pay_address: 'TAddr1',
      price_amount: 40,
      price_currency: 'usd',
      pay_amount: 40.123456,
      actually_paid: status === 'waiting' ? 0 : 40.123456,
      pay_currency: 'usdttrc20',
      order_id: p.id,
      ...extra,
    });

    // Unsigned / wrongly signed: rejected.
    await request(app).post('/api/billing/crypto/ipn').send(ipn('finished')).expect(401);
    await request(app).post('/api/billing/crypto/ipn').set('x-nowpayments-sig', 'deadbeef').send(ipn('finished')).expect(401);

    // Confirming on chain: still pending.
    const confirming = ipn('confirming');
    await request(app).post('/api/billing/crypto/ipn').set('x-nowpayments-sig', signIpn(confirming)).send(confirming).expect(200);
    expect((await agent.get('/api/auth/me')).body.next).toBe('plans');

    const finished = ipn('finished', { payin_hash: '0xabc' });
    await request(app).post('/api/billing/crypto/ipn').set('x-nowpayments-sig', signIpn(finished)).send(finished).expect(200);
    const me = await agent.get('/api/auth/me');
    expect(me.body.next).toBe('activate');
    expect(me.body.subscription.provider).toBe('crypto');
    expect(daysFromNow(me.body.subscription.currentPeriodEnd)).toBe(365);
  });

  it('ignores a signed IPN for less than the plan price', async () => {
    const agent = await verifiedUser('cheap@example.com');
    const res = await agent.post('/api/billing/crypto/payment').send({ plan: 'yearly', currency: 'btc' }).expect(201);
    const body = { payment_id: 5001, payment_status: 'finished', price_amount: 1, pay_currency: 'btc', order_id: res.body.payment.id };
    await request(app).post('/api/billing/crypto/ipn').set('x-nowpayments-sig', signIpn(body)).send(body).expect(200);
    expect((await agent.get('/api/auth/me')).body.next).toBe('plans');
  });

  it('picks up a finished deposit by polling if the IPN never arrives', async () => {
    const agent = await verifiedUser('cpoll@example.com');
    const res = await agent.post('/api/billing/crypto/payment').send({ plan: 'quarterly', currency: 'btc' }).expect(201);
    fake.npStatus = { payment_id: 5001, payment_status: 'finished', price_amount: 12, pay_currency: 'btc', order_id: res.body.payment.id };
    const status = await agent.get(`/api/billing/payments/${res.body.payment.id}`);
    expect(status.body.payment.status).toBe('paid');
    expect((await agent.get('/api/auth/me')).body.subscription.plan).toBe('quarterly');
  });

  it("doesn't show one user's payment to another", async () => {
    const owner = await verifiedUser('own@example.com');
    const other = await verifiedUser('other@example.com');
    const res = await owner.post('/api/billing/crypto/payment').send({ plan: 'quarterly', currency: 'btc' }).expect(201);
    await other.get(`/api/billing/payments/${res.body.payment.id}`).expect(404);
  });
});

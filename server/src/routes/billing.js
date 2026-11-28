import express, { Router } from 'express';
import Stripe from 'stripe';
import { config } from '../config.js';
import { query } from '../db.js';
import { ah, HttpError, safeEqual } from '../lib/util.js';
import { requireAuth, requireVerified } from '../middleware/guards.js';
import { getSubscription } from '../services/access.js';
import { createDeposit, getDeposit, mapDepositStatus, verifyIpn } from '../services/crypto.js';
import { callbackValue, normalizeKenyanPhone, queryStkPush, sendStkPush } from '../services/mpesa.js';
import {
  assertCanPurchase,
  assertPlan,
  createPayment,
  getPaymentForUser,
  markPaid,
  markUnpaid,
  publicPayment,
  updatePayment,
} from '../services/payments.js';

export const billingRouter = Router();
const stripe = config.stripe.secretKey ? new Stripe(config.stripe.secretKey) : null;
const needsLogin = [requireAuth, requireVerified];
const PLAN_LABEL = { quarterly: 'Quarterly', yearly: 'Yearly' };

function requireMethod(method) {
  if (!config.methods[method]) throw new HttpError(503, 'METHOD_UNAVAILABLE', 'That payment method is not available right now.');
}

// ---------------------------------------------------------------------------
// What the plans page shows
// ---------------------------------------------------------------------------
billingRouter.get('/config', (req, res) => {
  const { quarterly, yearly } = config.plans;
  res.json({
    methods: config.methods,
    plans: {
      quarterly: { days: quarterly.days, usd: quarterly.usd, kes: quarterly.kes },
      yearly: { days: yearly.days, usd: yearly.usd, kes: yearly.kes },
    },
    cryptoCurrencies: config.crypto.currencies,
  });
});

// ---------------------------------------------------------------------------
// Card: Stripe Checkout (recurring every 3 months or every year)
// ---------------------------------------------------------------------------
const STRIPE_PRICE = { quarterly: () => config.stripe.priceQuarterly, yearly: () => config.stripe.priceYearly };

function planFromPrice(priceId) {
  if (priceId && priceId === config.stripe.priceQuarterly) return 'quarterly';
  if (priceId && priceId === config.stripe.priceYearly) return 'yearly';
  return null;
}

async function saveStripeSubscription(userId, sub) {
  const item = sub.items?.data?.[0];
  const periodEnd = sub.current_period_end ?? item?.current_period_end ?? null;
  const plan = sub.metadata?.plan || planFromPrice(item?.price?.id);
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  // Don't let an old/cancelled Stripe subscription overwrite time the user prepaid with M-Pesa or crypto.
  await query(
    `INSERT INTO subscriptions (user_id, stripe_customer_id, stripe_subscription_id, plan, provider, status, current_period_end, updated_at)
     VALUES ($1, $2, $3, $4, 'stripe', $5, $6, now())
     ON CONFLICT (user_id) DO UPDATE SET
       stripe_customer_id = EXCLUDED.stripe_customer_id,
       stripe_subscription_id = EXCLUDED.stripe_subscription_id,
       plan = COALESCE(EXCLUDED.plan, subscriptions.plan),
       provider = 'stripe',
       status = EXCLUDED.status,
       current_period_end = EXCLUDED.current_period_end,
       updated_at = now()
     WHERE subscriptions.provider IS NULL
        OR subscriptions.provider = 'stripe'
        OR EXCLUDED.status IN ('active', 'trialing')
        OR subscriptions.current_period_end IS NULL
        OR subscriptions.current_period_end < now()`,
    [userId, customer, sub.id, plan, sub.status, periodEnd ? new Date(periodEnd * 1000) : null],
  );
}

async function userIdForSubscription(sub) {
  if (sub.metadata?.userId) return sub.metadata.userId;
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  const { rows } = await query(`SELECT user_id FROM subscriptions WHERE stripe_customer_id = $1`, [customer]);
  return rows[0]?.user_id || null;
}

billingRouter.post(
  '/stripe/checkout',
  ...needsLogin,
  ah(async (req, res) => {
    requireMethod('stripe');
    const plan = req.body?.plan;
    assertPlan(plan);
    const existing = await assertCanPurchase(req.user.id, 'stripe');
    const priceId = STRIPE_PRICE[plan]();
    if (!priceId) throw new HttpError(503, 'METHOD_UNAVAILABLE', `STRIPE_PRICE_${plan.toUpperCase()} is not set.`);

    let customerId = existing?.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({ email: req.user.email, metadata: { userId: req.user.id } });
      customerId = customer.id;
      await query(
        `INSERT INTO subscriptions (user_id, stripe_customer_id) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET stripe_customer_id = EXCLUDED.stripe_customer_id, updated_at = now()`,
        [req.user.id, customerId],
      );
    }
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: req.user.id,
      line_items: [{ price: priceId, quantity: 1 }],
      allow_promotion_codes: true,
      metadata: { userId: req.user.id, plan },
      subscription_data: { metadata: { userId: req.user.id, plan } },
      success_url: `${config.appUrl}/activate?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.appUrl}/plans?checkout=cancelled`,
    });
    res.json({ url: session.url });
  }),
);

// Called by the Activate page right after Stripe redirects back, so nobody waits for the webhook.
billingRouter.post(
  '/stripe/confirm',
  requireAuth,
  ah(async (req, res) => {
    if (!stripe || !req.body?.sessionId) return res.json({ ok: true });
    const session = await stripe.checkout.sessions.retrieve(String(req.body.sessionId));
    if (session.client_reference_id !== req.user.id) throw new HttpError(403, 'FORBIDDEN', 'This checkout belongs to another account.');
    if (session.subscription) {
      const id = typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
      await saveStripeSubscription(req.user.id, await stripe.subscriptions.retrieve(id));
    }
    res.json({ ok: true });
  }),
);

billingRouter.post(
  '/portal',
  requireAuth,
  ah(async (req, res) => {
    const sub = await getSubscription(req.user.id);
    if (!stripe || !sub?.stripe_customer_id) throw new HttpError(400, 'NO_BILLING_ACCOUNT', 'No card billing account to manage.');
    const portal = await stripe.billingPortal.sessions.create({ customer: sub.stripe_customer_id, return_url: `${config.appUrl}/dashboard` });
    res.json({ url: portal.url });
  }),
);

// Mounted in app.js BEFORE express.json(), because Stripe signs the raw body.
export const stripeWebhook = [
  express.raw({ type: 'application/json' }),
  ah(async (req, res) => {
    if (!stripe || !config.stripe.webhookSecret) return res.status(400).send('Stripe webhook not configured');
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), config.stripe.webhookSecret);
    } catch (err) {
      return res.status(400).send(`Webhook signature check failed: ${err.message}`);
    }
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      if (session.mode === 'subscription' && session.subscription && session.client_reference_id) {
        await saveStripeSubscription(session.client_reference_id, await stripe.subscriptions.retrieve(session.subscription));
      }
    } else if (event.type.startsWith('customer.subscription.')) {
      const sub = event.data.object;
      const userId = await userIdForSubscription(sub);
      if (userId) await saveStripeSubscription(userId, sub);
    }
    res.json({ received: true });
  }),
];

// ---------------------------------------------------------------------------
// M-Pesa: STK push to the customer's phone
// ---------------------------------------------------------------------------
billingRouter.post(
  '/mpesa/stk',
  ...needsLogin,
  ah(async (req, res) => {
    requireMethod('mpesa');
    const plan = req.body?.plan;
    const { kes } = assertPlan(plan);
    const phone = normalizeKenyanPhone(req.body?.phone);
    if (!phone) throw new HttpError(400, 'INVALID_PHONE', 'Enter a Safaricom number like 0712 345 678.');
    await assertCanPurchase(req.user.id, 'mpesa');

    const payment = await createPayment({ user_id: req.user.id, provider: 'mpesa', plan, amount: kes, currency: 'KES', phone });
    try {
      const { checkoutRequestId } = await sendStkPush({ phone, amount: kes, description: `${PLAN_LABEL[plan]} plan` });
      await updatePayment(payment.id, { provider_ref: checkoutRequestId, provider_status: 'sent' });
    } catch (err) {
      await markUnpaid(payment.id, 'failed', 'stk_failed');
      throw err;
    }
    res.status(201).json({ payment: publicPayment({ ...payment, provider_status: 'sent' }) });
  }),
);

async function settleMpesa(payment, result, receipt) {
  if (result.state === 'paid') await markPaid(payment.id, { receipt, providerStatus: '0' });
  else if (result.state === 'failed') await markUnpaid(payment.id, 'failed', result.resultCode || result.resultDesc);
}

// Safaricom posts the result here. The secret token in the URL keeps strangers out, and we
// still double-check with Daraja's query API before granting access.
billingRouter.post(
  '/mpesa/callback/:token',
  ah(async (req, res) => {
    const ack = () => res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    if (!config.mpesa.callbackToken || !safeEqual(req.params.token, config.mpesa.callbackToken)) return res.status(404).end();

    const cb = req.body?.Body?.stkCallback;
    if (!cb?.CheckoutRequestID) return ack();
    const { rows } = await query(`SELECT * FROM payments WHERE provider = 'mpesa' AND provider_ref = $1`, [cb.CheckoutRequestID]);
    const payment = rows[0];
    if (!payment || payment.status !== 'pending') return ack();
    await updatePayment(payment.id, { raw: JSON.stringify(req.body), last_checked_at: new Date() });

    if (String(cb.ResultCode) !== '0') {
      await markUnpaid(payment.id, 'failed', String(cb.ResultCode));
      return ack();
    }
    const paidAmount = Number(callbackValue(cb, 'Amount'));
    if (paidAmount && paidAmount < Number(payment.amount)) {
      await markUnpaid(payment.id, 'failed', 'amount_mismatch');
      return ack();
    }
    const verified = await queryStkPush(cb.CheckoutRequestID).catch(() => ({ state: 'pending' }));
    await settleMpesa(payment, verified, callbackValue(cb, 'MpesaReceiptNumber') || null);
    ack();
  }),
);

// ---------------------------------------------------------------------------
// Crypto: a unique deposit address per payment (NOWPayments)
// ---------------------------------------------------------------------------
function cryptoFields(data) {
  return {
    provider_status: data.payment_status || null,
    actually_paid: data.actually_paid != null ? data.actually_paid : null,
    receipt: data.payin_hash || data.outcome_hash || null,
  };
}

async function settleCrypto(payment, data) {
  // The deposit must be for this payment and for the full USD price.
  if (String(data.order_id || payment.id) !== payment.id) return;
  if (data.price_amount != null && Number(data.price_amount) + 0.001 < Number(payment.amount)) return;
  const fields = cryptoFields(data);
  await updatePayment(payment.id, { ...fields, receipt: fields.receipt || payment.receipt, last_checked_at: new Date() });
  const state = mapDepositStatus(data.payment_status);
  if (state === 'paid') await markPaid(payment.id, { receipt: fields.receipt, providerStatus: data.payment_status });
  else if (state !== 'pending') await markUnpaid(payment.id, state, data.payment_status);
}

billingRouter.post(
  '/crypto/payment',
  ...needsLogin,
  ah(async (req, res) => {
    requireMethod('crypto');
    const plan = req.body?.plan;
    const { usd } = assertPlan(plan);
    const coin = String(req.body?.currency || '').toLowerCase();
    if (!config.crypto.currencies.includes(coin)) throw new HttpError(400, 'INVALID_CURRENCY', 'Choose one of the listed coins.');
    await assertCanPurchase(req.user.id, 'crypto');

    // Reuse an open deposit for the same plan and coin instead of creating a new address every click.
    const open = await query(
      `SELECT * FROM payments WHERE user_id = $1 AND provider = 'crypto' AND status = 'pending'
         AND plan = $2 AND pay_currency = $3 AND (expires_at IS NULL OR expires_at > now() + interval '10 minutes')
       ORDER BY created_at DESC LIMIT 1`,
      [req.user.id, plan, coin],
    );
    if (open.rows[0]) return res.json({ payment: publicPayment(open.rows[0]) });

    const payment = await createPayment({ user_id: req.user.id, provider: 'crypto', plan, amount: usd, currency: 'USD', pay_currency: coin });
    let deposit;
    try {
      deposit = await createDeposit({ orderId: payment.id, amountUsd: usd, payCurrency: coin, description: `AI Scanner ${PLAN_LABEL[plan]} plan` });
    } catch (err) {
      await markUnpaid(payment.id, 'failed', 'create_failed');
      throw err;
    }
    const expires = deposit.expiration_estimate_date ? new Date(deposit.expiration_estimate_date) : null;
    const fields = {
      provider_ref: String(deposit.payment_id),
      provider_status: deposit.payment_status || 'waiting',
      pay_address: deposit.pay_address,
      pay_amount: deposit.pay_amount,
      pay_currency: deposit.pay_currency || coin,
      expires_at: expires && !Number.isNaN(expires.getTime()) ? expires : null,
    };
    await updatePayment(payment.id, fields);
    res.status(201).json({ payment: publicPayment({ ...payment, ...fields }) });
  }),
);

// NOWPayments posts status changes here, signed with your IPN secret.
billingRouter.post(
  '/crypto/ipn',
  ah(async (req, res) => {
    if (!verifyIpn(req.body, req.get('x-nowpayments-sig'))) return res.status(401).json({ error: 'BAD_SIGNATURE' });
    const { payment_id: providerId, order_id: orderId } = req.body || {};
    const { rows } = await query(`SELECT * FROM payments WHERE provider = 'crypto' AND provider_ref = $1`, [String(providerId)]);
    const payment = rows[0];
    if (payment && (!orderId || String(orderId) === payment.id)) {
      await updatePayment(payment.id, { raw: JSON.stringify(req.body) });
      await settleCrypto(payment, req.body);
    }
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------------------
// Payment status (the checkout screen polls this). If a callback never arrived,
// this asks the provider directly, so payments still go through.
// ---------------------------------------------------------------------------
billingRouter.get(
  '/payments/:id',
  requireAuth,
  ah(async (req, res) => {
    let payment = await getPaymentForUser(req.params.id, req.user.id);
    if (!payment) throw new HttpError(404, 'NOT_FOUND', 'Payment not found.');

    const age = Date.now() - new Date(payment.created_at).getTime();
    const sinceCheck = payment.last_checked_at ? Date.now() - new Date(payment.last_checked_at).getTime() : Infinity;

    if (payment.status === 'pending' && payment.provider_ref) {
      try {
        if (payment.provider === 'mpesa' && age > 10_000 && sinceCheck > 5_000) {
          await updatePayment(payment.id, { last_checked_at: new Date() });
          const result = await queryStkPush(payment.provider_ref);
          if (result.state === 'pending' && age > 3 * 60_000) await markUnpaid(payment.id, 'expired', 'timeout');
          else await settleMpesa(payment, result, null);
        } else if (payment.provider === 'crypto' && sinceCheck > 15_000) {
          await settleCrypto(payment, await getDeposit(payment.provider_ref));
        }
      } catch (err) {
        console.error(`[payments] status check ${payment.id}:`, err.message);
      }
      payment = await getPaymentForUser(payment.id, req.user.id);
    }
    res.json({ payment: publicPayment(payment) });
  }),
);

// ---------------------------------------------------------------------------
// Test payment (development only, unless ALLOW_MOCK_BILLING=true)
// ---------------------------------------------------------------------------
billingRouter.post(
  '/mock/pay',
  ...needsLogin,
  ah(async (req, res) => {
    requireMethod('mock');
    const plan = req.body?.plan;
    const { usd } = assertPlan(plan);
    await assertCanPurchase(req.user.id, 'mock');
    const payment = await createPayment({ user_id: req.user.id, provider: 'mock', plan, amount: usd || 0, currency: 'USD' });
    await markPaid(payment.id, { providerStatus: 'mock' });
    res.json({ payment: publicPayment({ ...payment, status: 'paid' }) });
  }),
);

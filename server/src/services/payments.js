import { config } from '../config.js';
import { query, tx } from '../db.js';
import { HttpError } from '../lib/util.js';
import { getSubscription, isSubscriptionActive } from './access.js';

export const PLAN_NAMES = ['quarterly', 'yearly'];

export function assertPlan(plan) {
  if (!PLAN_NAMES.includes(plan)) throw new HttpError(400, 'INVALID_PLAN', 'Choose the quarterly or yearly plan.');
  return config.plans[plan];
}

/**
 * Card subscriptions renew on their own, so we don't take a second payment on top of one.
 * M-Pesa and crypto are prepaid: paying again while active adds time to the end of the current period.
 */
export async function assertCanPurchase(userId, method) {
  const sub = await getSubscription(userId);
  if (!isSubscriptionActive(sub)) return sub;
  if (sub.provider === 'stripe') {
    throw new HttpError(409, 'ALREADY_SUBSCRIBED', 'Your card subscription is active and renews automatically. Manage it from Billing.');
  }
  if (method === 'stripe') {
    throw new HttpError(409, 'ALREADY_SUBSCRIBED', 'You can switch to card payments when your current period ends.');
  }
  return sub;
}

export async function createPayment(fields) {
  const cols = Object.keys(fields);
  const { rows } = await query(
    `INSERT INTO payments (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    Object.values(fields),
  );
  return rows[0];
}

export async function updatePayment(id, fields) {
  const cols = Object.keys(fields);
  if (!cols.length) return;
  await query(
    `UPDATE payments SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
    [id, ...Object.values(fields)],
  );
}

/**
 * Mark a payment as paid and add its days to the user's subscription, exactly once.
 * Safe to call again for the same payment (callbacks and status checks can race).
 */
export async function markPaid(paymentId, extra = {}) {
  return tx(async (db) => {
    const { rows } = await db.query(
      `UPDATE payments
          SET status = 'paid', paid_at = now(), updated_at = now(),
              receipt = COALESCE($2, receipt), provider_status = COALESCE($3, provider_status)
        WHERE id = $1 AND status IN ('pending', 'expired')
        RETURNING user_id, plan, provider`,
      [paymentId, extra.receipt || null, extra.providerStatus || null],
    );
    const payment = rows[0];
    if (!payment) return false; // already handled
    await db.query(
      `INSERT INTO subscriptions (user_id, plan, provider, status, current_period_end, updated_at)
       VALUES ($1, $2, $3, 'active', now() + make_interval(days => $4), now())
       ON CONFLICT (user_id) DO UPDATE SET
         plan = EXCLUDED.plan,
         provider = EXCLUDED.provider,
         status = 'active',
         current_period_end = GREATEST(
           CASE WHEN subscriptions.status IN ('active', 'trialing') THEN subscriptions.current_period_end END,
           now()
         ) + make_interval(days => $4),
         updated_at = now()`,
      [payment.user_id, payment.plan, payment.provider, config.plans[payment.plan].days],
    );
    await db.query(`INSERT INTO auth_events (user_id, type) VALUES ($1, $2)`, [payment.user_id, `payment_${payment.provider}`]);
    return true;
  });
}

export async function markUnpaid(paymentId, status, providerStatus) {
  await query(
    `UPDATE payments SET status = $2, provider_status = COALESCE($3, provider_status), updated_at = now()
      WHERE id = $1 AND status = 'pending'`,
    [paymentId, status, providerStatus || null],
  );
}

export async function getPaymentForUser(id, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
  const { rows } = await query(`SELECT * FROM payments WHERE id = $1 AND user_id = $2`, [id, userId]);
  return rows[0] || null;
}

export function publicPayment(p) {
  return {
    id: p.id,
    provider: p.provider,
    plan: p.plan,
    status: p.status,
    providerStatus: p.provider_status,
    amount: Number(p.amount),
    currency: p.currency,
    receipt: p.receipt,
    phone: p.phone ? `${p.phone.slice(0, 6)}***${p.phone.slice(-3)}` : null,
    payAddress: p.pay_address,
    payAmount: p.pay_amount != null ? String(Number(p.pay_amount)) : null,
    payCurrency: p.pay_currency,
    actuallyPaid: p.actually_paid != null ? String(Number(p.actually_paid)) : null,
    expiresAt: p.expires_at,
    createdAt: p.created_at,
  };
}

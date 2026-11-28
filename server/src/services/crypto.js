// Crypto deposits through NOWPayments. Every payment gets its own deposit address,
// and NOWPayments tells us (signed IPN) when the coins arrive and are confirmed.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { HttpError, safeEqual } from '../lib/util.js';

const apiUrl = () => (config.crypto.sandbox ? 'https://api-sandbox.nowpayments.io/v1' : 'https://api.nowpayments.io/v1');
export const cryptoIpnUrl = () => `${config.appUrl}/api/billing/crypto/ipn`;

async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${apiUrl()}${path}`, {
    method,
    headers: { 'x-api-key': config.crypto.apiKey, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export async function createDeposit({ orderId, amountUsd, payCurrency, description }) {
  const { ok, data } = await call('/payment', {
    method: 'POST',
    body: {
      price_amount: amountUsd,
      price_currency: 'usd',
      pay_currency: payCurrency,
      order_id: orderId,
      order_description: description,
      ipn_callback_url: cryptoIpnUrl(),
    },
  });
  if (!ok || !data.pay_address) {
    throw new HttpError(502, 'CRYPTO_FAILED', data.message || "Couldn't create a deposit address. Try another coin or try again.");
  }
  return data;
}

export async function getDeposit(providerPaymentId) {
  const { ok, data } = await call(`/payment/${encodeURIComponent(providerPaymentId)}`);
  if (!ok) throw new Error(`NOWPayments status ${providerPaymentId} failed`);
  return data;
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortDeep(value[key]);
        return acc;
      }, {});
  }
  return value;
}

export function signIpn(body, secret = config.crypto.ipnSecret) {
  return crypto.createHmac('sha512', secret).update(JSON.stringify(sortDeep(body))).digest('hex');
}

/** IPN signature: HMAC-SHA512 of the JSON body with keys sorted, using your IPN secret. */
export function verifyIpn(body, signature) {
  if (!signature || !config.crypto.ipnSecret) return false;
  return safeEqual(signIpn(body), String(signature).toLowerCase());
}

/** NOWPayments status → our payment status. */
export function mapDepositStatus(status) {
  if (status === 'finished' || status === 'confirmed') return 'paid';
  if (status === 'failed' || status === 'refunded') return 'failed';
  if (status === 'expired') return 'expired';
  return 'pending'; // waiting, confirming, sending, partially_paid
}

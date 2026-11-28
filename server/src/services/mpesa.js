// M-Pesa Express (STK push) through Safaricom's Daraja API.
import { config } from '../config.js';
import { HttpError } from '../lib/util.js';

const baseUrl = () => (config.mpesa.env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke');

export const mpesaCallbackUrl = () => `${config.appUrl}/api/billing/mpesa/callback/${config.mpesa.callbackToken}`;

/** 0712345678 / 712345678 / +254712345678 / 254112345678  →  2547XXXXXXXX or 2541XXXXXXXX */
export function normalizeKenyanPhone(input) {
  const s = String(input || '').replace(/[\s()-]/g, '');
  const m = s.match(/^(?:\+?254|0)?([17]\d{8})$/);
  return m ? `254${m[1]}` : null;
}

let cachedToken = { value: null, expires: 0 };

async function accessToken() {
  if (cachedToken.value && Date.now() < cachedToken.expires) return cachedToken.value;
  const basic = Buffer.from(`${config.mpesa.consumerKey}:${config.mpesa.consumerSecret}`).toString('base64');
  const res = await fetch(`${baseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${basic}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`M-Pesa auth failed (${res.status})`);
  cachedToken = { value: data.access_token, expires: Date.now() + (Number(data.expires_in || 3599) - 60) * 1000 };
  return cachedToken.value;
}

// Daraja wants Kenyan time (UTC+3) as YYYYMMDDHHmmss.
function timestamp() {
  return new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

const password = (ts) => Buffer.from(`${config.mpesa.shortcode}${config.mpesa.passkey}${ts}`).toString('base64');

async function darajaPost(path, body) {
  const res = await fetch(`${baseUrl()}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

/** Sends the PIN prompt to the customer's phone. Returns the CheckoutRequestID. */
export async function sendStkPush({ phone, amount, description }) {
  const ts = timestamp();
  const { ok, data } = await darajaPost('/mpesa/stkpush/v1/processrequest', {
    BusinessShortCode: config.mpesa.shortcode,
    Password: password(ts),
    Timestamp: ts,
    TransactionType: config.mpesa.transactionType,
    Amount: Math.ceil(amount),
    PartyA: phone,
    PartyB: config.mpesa.partyB,
    PhoneNumber: phone,
    CallBackURL: mpesaCallbackUrl(),
    AccountReference: config.mpesa.accountReference.slice(0, 12),
    TransactionDesc: description.slice(0, 13),
  });
  if (!ok || String(data.ResponseCode) !== '0' || !data.CheckoutRequestID) {
    throw new HttpError(
      502,
      'MPESA_FAILED',
      data.errorMessage || data.ResponseDescription || "M-Pesa couldn't send the payment request. Check the number and try again.",
    );
  }
  return { checkoutRequestId: data.CheckoutRequestID, merchantRequestId: data.MerchantRequestID };
}

/**
 * Asks Daraja what happened to an STK push.
 * Returns { state: 'paid' | 'failed' | 'pending', resultCode, resultDesc }.
 */
export async function queryStkPush(checkoutRequestId) {
  const ts = timestamp();
  const { ok, data } = await darajaPost('/mpesa/stkpushquery/v1/query', {
    BusinessShortCode: config.mpesa.shortcode,
    Password: password(ts),
    Timestamp: ts,
    CheckoutRequestID: checkoutRequestId,
  });
  // While the customer is still on the PIN prompt, Daraja answers with an error ("being processed").
  if (!ok || data.ResultCode === undefined) return { state: 'pending', resultDesc: data.errorMessage || null };
  const code = String(data.ResultCode);
  return { state: code === '0' ? 'paid' : 'failed', resultCode: code, resultDesc: data.ResultDesc || null };
}

/** Reads a value (Amount, MpesaReceiptNumber, PhoneNumber...) from a callback's metadata. */
export function callbackValue(stkCallback, name) {
  const items = stkCallback?.CallbackMetadata?.Item || [];
  return items.find((i) => i.Name === name)?.Value;
}

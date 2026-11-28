// Text messages for two-factor codes. Africa's Talking (Kenya and most of Africa) or Twilio (everywhere).
// Without either configured, messages are printed to the server log (development) or kept in smsOutbox (tests).
import { config } from '../config.js';

export const smsOutbox = [];

/** Kenyan-friendly: 0712 345 678 → +254712345678. Anything else must already be international (+...). */
export function normalizePhone(input) {
  const raw = String(input || '').replace(/[\s()-]/g, '');
  if (/^0[17]\d{8}$/.test(raw)) return `+254${raw.slice(1)}`;
  if (/^254[17]\d{8}$/.test(raw)) return `+${raw}`;
  if (/^\+[1-9]\d{7,14}$/.test(raw)) return raw;
  return null;
}
export const maskPhone = (p) => (p ? `${p.slice(0, 4)} ••• ${p.slice(-3)}` : null);

export async function sendSms(to, text) {
  const { sms } = config;
  if (config.isTest) {
    smsOutbox.push({ to, text });
    return;
  }
  if (sms.provider === 'africastalking') {
    const res = await fetch(sms.atSandbox ? 'https://api.sandbox.africastalking.com/version1/messaging' : 'https://api.africastalking.com/version1/messaging', {
      method: 'POST',
      headers: { apiKey: sms.atApiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: sms.atUsername, to, message: text, ...(sms.atSenderId ? { from: sms.atSenderId } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    const r = data.SMSMessageData?.Recipients?.[0];
    if (!res.ok || (r && !/success/i.test(r.status))) throw new Error(`SMS failed: ${r?.status || res.status}`);
    return;
  }
  if (sms.provider === 'twilio') {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sms.twilioSid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${sms.twilioSid}:${sms.twilioToken}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: sms.twilioFrom, Body: text }),
    });
    if (!res.ok) throw new Error(`SMS failed: ${res.status}`);
    return;
  }
  console.log(`\n[sms] To: ${to}\n${text}\n`);
}

// Personal trade codes for high-reward ("premium") signals.
//
// A premium signal's entry, stop and targets are never shown to subscribers while it's open, so a
// screenshot or forwarded message gives nothing away. Instead every subscriber gets their own code,
// sent privately (Telegram / Discord DM) and shown in their dashboard. Pasting it in the dashboard
// places the trade on their own broker. A code only works:
//   - for the account it was made for (someone else pasting it is refused and logged),
//   - on that account's activated device (a device change replaces the code),
//   - once, and only while the signal is open.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { query } from '../db.js';
import { open, seal } from '../lib/secretbox.js';
import { HttpError, sha256 } from '../lib/util.js';
import { getLinks } from './delivery.js';
import { discord } from './discord.js';
import { createRequest, decide } from './execution.js';
import { telegram } from './telegram.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const n = (v) => (v === null || v === undefined ? null : Number(v));

/** AIS-7KQ3-9XPM-T4WD: 12 random characters, 60 bits. */
export function newCode() {
  const chars = Array.from(crypto.randomBytes(12), (b) => ALPHABET[b % 32]).join('');
  return `AIS-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}
/** Accepts lower case, spaces, missing dashes, with or without the AIS- prefix. */
export function normalizeCode(input) {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = raw.length === 15 && raw.startsWith('AIS') ? raw.slice(3) : raw;
  return /^[A-Z2-9]{12}$/.test(body) ? body : null;
}
const hashOf = (body) => sha256(`trade-code:${body}`);
const pretty = (body) => `AIS-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8)}`;

/** Reward ratio of the main target (TP1) against the stop. */
export function rewardRatio(s) {
  const entry = n(s.entry_price ?? s.entryPrice);
  const tp = n(s.take_profit ?? s.takeProfit);
  const sl = n(s.stop_loss ?? s.stopLoss);
  if (entry === null || tp === null || sl === null || entry === sl) return null;
  return Math.round((Math.abs(tp - entry) / Math.abs(entry - sl)) * 100) / 100;
}
export const isPremiumRR = (rr) => rr !== null && rr >= config.premiumMinRR;

async function activeDevice(userId) {
  const { rows } = await query(`SELECT id FROM devices WHERE user_id = $1 AND revoked_at IS NULL LIMIT 1`, [userId]);
  return rows[0]?.id || null;
}

/** The subscriber's code for a signal, made (or replaced after a device change) as needed. */
export async function codeFor(userId, signalId, deviceId) {
  const { rows } = await query(`SELECT * FROM trade_codes WHERE user_id = $1 AND signal_id = $2`, [userId, signalId]);
  const have = rows[0];
  if (have && (have.redeemed_at || have.device_id === deviceId)) return { row: have, code: pretty(open(have.code_enc)), fresh: false };
  const body = normalizeCode(newCode());
  const r = have
    ? await query(`UPDATE trade_codes SET code_hash = $2, code_enc = $3, device_id = $4, sent_via = '{}', created_at = now() WHERE id = $1 RETURNING *`, [have.id, hashOf(body), seal(body), deviceId])
    : await query(
        `INSERT INTO trade_codes (user_id, signal_id, device_id, code_hash, code_enc) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, signal_id) DO NOTHING RETURNING *`,
        [userId, signalId, deviceId, hashOf(body), seal(body)],
      );
  if (!r.rows[0]) return codeFor(userId, signalId, deviceId); // lost a race with another request: read theirs
  return { row: r.rows[0], code: pretty(body), fresh: true };
}

function dmText(signal, code) {
  return [
    `🔒 Your personal trade code: ${signal.pair}${signal.timeframe ? ` · ${signal.timeframe}` : ''} · ${Number(signal.reward_ratio).toFixed(1)}R`,
    code,
    `Paste it in your dashboard (${config.appUrl}/dashboard) to place this trade on your broker with the stop and target set.`,
    'This code only works on your account and your activated device, once. Sharing it does nothing for anyone else.',
  ].join('\n');
}

/** New premium signal: a code for every paying subscriber with an activated device, sent by DM. */
export async function issueAndSend(signal) {
  if (!signal.premium || signal.status !== 'open') return 0;
  const { rows: users } = await query(
    `SELECT s.user_id, d.id AS device_id FROM subscriptions s
       JOIN devices d ON d.user_id = s.user_id AND d.revoked_at IS NULL
      WHERE s.status IN ('active', 'trialing') AND (s.current_period_end IS NULL OR s.current_period_end > now())`,
  );
  let sent = 0;
  for (const u of users) {
    try {
      const { row, code } = await codeFor(u.user_id, signal.id, u.device_id);
      const links = await getLinks(u.user_id);
      const via = [];
      if (links.telegram && config.channels.telegram) {
        await telegram.sendMessage(links.telegram.external_id, dmText(signal, code)).then(() => via.push('telegram')).catch((e) => console.error('[codes] telegram:', e.message));
      }
      if (links.discord && config.channels.discord) {
        await discord.dm(links.discord.external_id, dmText(signal, code)).then(() => via.push('discord')).catch((e) => console.error('[codes] discord:', e.message));
      }
      if (via.length) {
        await query(`UPDATE trade_codes SET sent_via = $2 WHERE id = $1`, [row.id, via]);
        sent += 1;
      }
    } catch (err) {
      console.error(`[codes] user ${u.user_id}:`, err.message);
    }
  }
  return sent;
}

/** The subscriber's codes for every open premium signal (made on the spot for new subscribers). */
export async function myCodes(userId, deviceId) {
  const { rows: sigs } = await query(`SELECT * FROM signals WHERE status = 'open' AND premium ORDER BY issued_at DESC LIMIT 50`);
  const out = [];
  for (const s of sigs) {
    const { row, code } = await codeFor(userId, s.id, deviceId);
    const reqRow = row.request_id ? (await query(`SELECT status, error FROM trade_requests WHERE id = $1`, [row.request_id])).rows[0] : null;
    out.push({ signalId: s.id, pair: s.pair, timeframe: s.timeframe, rewardRatio: n(s.reward_ratio), code, sentVia: row.sent_via, redeemedAt: row.redeemed_at, trade: reqRow ? { status: reqRow.status, error: reqRow.error } : null });
  }
  return out;
}

const fail = (status, code, message) => {
  throw new HttpError(status, code, message);
};

/** Paste a code → place the trade on the subscriber's broker. */
export async function redeem({ req, code: input, accountId }) {
  const userId = req.user.id;
  const body = normalizeCode(input);
  if (!body) fail(400, 'INVALID_CODE', 'Trade codes look like AIS-7KQ3-9XPM-T4WD. Check it and try again.');
  const { rows } = await query(`SELECT c.*, s.status AS signal_status FROM trade_codes c JOIN signals s ON s.id = c.signal_id WHERE c.code_hash = $1`, [hashOf(body)]);
  const c = rows[0];
  if (!c) fail(400, 'INVALID_CODE', "That code doesn't exist. Check it, or copy it again from your Telegram, Discord or dashboard.");
  if (c.user_id !== userId) {
    await query(`INSERT INTO trade_code_misuse (code_id, owner_id, tried_by, reason, ip) VALUES ($1, $2, $3, 'other_account', $4)`, [c.id, c.user_id, userId, req.ip || null]);
    fail(403, 'CODE_NOT_YOURS', "This code belongs to another subscriber, so it can't place a trade on your account. Your own code is in your dashboard and DMs.");
  }
  if (c.device_id !== req.device.id) fail(403, 'CODE_REPLACED', 'You changed device, so this code was replaced. Your new code is on this page.');
  if (c.signal_status !== 'open') fail(409, 'SIGNAL_CLOSED', 'This signal has already closed, so its code no longer works.');
  if (c.redeemed_at) {
    const r = c.request_id ? (await query(`SELECT * FROM trade_requests WHERE id = $1`, [c.request_id])).rows[0] : null;
    if (r && ['executed', 'executing'].includes(r.status)) fail(409, 'CODE_USED', 'You already used this code. The trade is in My trades.');
  }

  const { rows: accounts } = await query(
    `SELECT * FROM trading_accounts WHERE user_id = $1 AND status = 'connected' AND risk_accepted_at IS NOT NULL ${accountId ? 'AND id = $2' : 'AND enabled'}
      ORDER BY created_at LIMIT 1`,
    accountId ? [userId, accountId] : [userId],
  );
  const account = accounts[0];
  if (!account) fail(400, 'NO_BROKER', 'Connect a broker account first (Brokers tab), then paste the code again.');

  // Claim the code (first paste wins), then place the order.
  const claim = await query(
    `UPDATE trade_codes SET redeemed_at = now() WHERE id = $1 AND (redeemed_at IS NULL OR request_id IS NULL OR request_id IN (SELECT id FROM trade_requests WHERE status IN ('failed', 'rejected', 'expired', 'skipped'))) RETURNING id`,
    [c.id],
  );
  if (!claim.rows[0]) fail(409, 'CODE_USED', 'You already used this code. The trade is in My trades.');
  const signal = (await query(`SELECT * FROM signals WHERE id = $1`, [c.signal_id])).rows[0];
  await query(`DELETE FROM trade_requests WHERE account_id = $1 AND signal_id = $2 AND status IN ('failed', 'rejected', 'expired', 'skipped')`, [account.id, signal.id]);
  let r = await createRequest(signal, account, { manual: true });
  if (!r) r = (await query(`SELECT * FROM trade_requests WHERE account_id = $1 AND signal_id = $2`, [account.id, signal.id])).rows[0];
  if (r.status === 'pending') r = await decide(r.id, userId, 'approve', 'code');
  await query(`UPDATE trade_codes SET request_id = $2, redeemed_at = CASE WHEN $3 THEN redeemed_at ELSE NULL END WHERE id = $1`, [c.id, r.id, ['executed', 'executing'].includes(r.status)]);
  return { request: r, account, signal };
}

/** Admin: how often each subscriber's codes were tried by someone else (last 90 days). */
export async function misuseCounts() {
  const { rows } = await query(`SELECT owner_id, count(*)::int AS n, max(created_at) AS last FROM trade_code_misuse WHERE created_at > now() - interval '90 days' GROUP BY owner_id`);
  return Object.fromEntries(rows.map((r) => [r.owner_id, { count: r.n, last: r.last }]));
}

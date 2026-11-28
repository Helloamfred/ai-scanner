// Sign-in steps after the password or the Google/Facebook/Apple redirect:
//   1. social sign-in on a browser we don't know → "Confirm sign-in" email (button link + 6-digit code)
//   2. two-factor on → authenticator code, SMS code or a backup code
//   3. signed in. "Remember this browser" skips steps 1 and 2 here for 30 days.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { query, tx } from '../db.js';
import { getDeviceToken } from '../lib/cookies.js';
import { open } from '../lib/secretbox.js';
import { randomCode, randomToken, safeEqual, sha256 } from '../lib/util.js';
import { sendEmail } from './email.js';
import { createSession, logEvent, setSessionPending } from './sessions.js';
import { maskPhone, sendSms } from './sms.js';
import { verifyTotp } from './totp.js';

const TRUST_DAYS = 30;
const MAX_ATTEMPTS = 5;
const codeHash = (id, code) => sha256(`${id}:${String(code).replace(/\D/g, '')}`);

export async function getUser(id) {
  const { rows } = await query(`SELECT * FROM users WHERE id = $1`, [id]);
  return rows[0] || null;
}
export const has2fa = (u) => Boolean(u && (u.totp_enabled_at || u.sms_2fa_at));
export const methodsFor = (u) => ({ totp: Boolean(u.totp_enabled_at), sms: Boolean(u.sms_2fa_at), phone: maskPhone(u.phone), backup: (u.backup_codes || []).length > 0 });

export async function isTrusted(req, res, userId) {
  const did = getDeviceToken(req, res);
  if (!did) return false;
  const { rows } = await query(`SELECT 1 FROM trusted_browsers WHERE user_id = $1 AND device_hash = $2 AND expires_at > now()`, [userId, sha256(did)]);
  return Boolean(rows[0]);
}
export async function trustBrowser(req, res, userId) {
  const did = getDeviceToken(req, res, { create: true });
  await query(
    `INSERT INTO trusted_browsers (user_id, device_hash, expires_at) VALUES ($1, $2, now() + make_interval(days => ${TRUST_DAYS}))
     ON CONFLICT (user_id, device_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
    [userId, sha256(did)],
  );
}

function browserName(req) {
  const ua = req.get('user-agent') || '';
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'a browser';
  const o = /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? `${b} on ${o}` : b;
}

/** Email with a "Confirm sign-in" button and the same code, for this pending session. */
export async function sendLoginEmail(req, user, sessionId, { provider, meta = {} } = {}) {
  const recent = await query(`SELECT created_at FROM challenges WHERE session_id = $1 AND kind = 'login_email' ORDER BY created_at DESC LIMIT 1`, [sessionId]);
  if (recent.rows[0] && Date.now() - new Date(recent.rows[0].created_at).getTime() < 30000) {
    return { throttled: true };
  }
  const code = randomCode();
  const link = randomToken(32);
  const id = crypto.randomUUID();
  await query(`UPDATE challenges SET used_at = now() WHERE session_id = $1 AND kind = 'login_email' AND used_at IS NULL`, [sessionId]);
  await query(
    `INSERT INTO challenges (id, user_id, session_id, kind, code_hash, link_hash, meta, expires_at)
     VALUES ($1, $2, $3, 'login_email', $4, $5, $6, now() + interval '15 minutes')`,
    [id, user.id, sessionId, codeHash(id, code), sha256(link), JSON.stringify({ ...meta, provider: provider || meta.provider || null })],
  );
  const via = provider ? `${provider[0].toUpperCase()}${provider.slice(1)}` : 'your account';
  await sendEmail({
    to: user.email,
    subject: `${code} is your code to finish signing in to AI Scanner`,
    text:
      `Someone (hopefully you) is signing in to AI Scanner with ${via} on ${browserName(req)}.\n\n` +
      `Confirm it here:\n${config.appUrl}/login/confirm?t=${encodeURIComponent(link)}\n\n` +
      `Or type this code on the sign-in page: ${code}\n\n` +
      `The link and code expire in 15 minutes. If this wasn't you, ignore this email: nobody gets in without it.`,
  });
  return { sent: true };
}

/**
 * Start a session after the password check or the social redirect, with whatever steps this sign-in needs.
 * Returns { pending: 'email' | '2fa' | null, sessionId }.
 */
export async function beginLogin(req, res, basicUser, { social = null, linkMeta = null } = {}) {
  const user = await getUser(basicUser.id);
  const trusted = await isTrusted(req, res, user.id);
  const needEmail = Boolean(social) && Boolean(linkMeta || !user.email_verified_at || (config.confirmSocialLogins && !trusted));
  const need2fa = has2fa(user) && !trusted;
  const pending = needEmail ? 'email' : need2fa ? '2fa' : null;
  const sessionId = await createSession(req, res, user.id, { pending });
  if (pending === 'email') await sendLoginEmail(req, user, sessionId, { provider: social, meta: linkMeta || {} });
  if (!pending && social && !trusted) await trustBrowser(req, res, user.id); // first full social sign-in here
  return { pending, sessionId };
}

/** The email step is done: link a waiting social login, verify the email, then 2FA or signed in. */
async function afterEmail(req, res, challenge) {
  const meta = challenge.meta || {};
  await tx(async (db) => {
    await db.query(`UPDATE challenges SET used_at = now() WHERE id = $1`, [challenge.id]);
    await db.query(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1`, [challenge.user_id]);
    if (meta.linkProvider && meta.linkProviderUserId) {
      await db.query(
        `INSERT INTO oauth_accounts (user_id, provider, provider_user_id) VALUES ($1, $2, $3) ON CONFLICT (provider, provider_user_id) DO NOTHING`,
        [challenge.user_id, meta.linkProvider, meta.linkProviderUserId],
      );
    }
  });
  const user = await getUser(challenge.user_id);
  const next = has2fa(user) ? '2fa' : null;
  await setSessionPending(challenge.session_id, next);
  await logEvent(req, 'login_confirmed_email', { userId: user.id });
  return { user, next };
}

/** "Confirm sign-in" code typed on the waiting page. */
export async function confirmByCode(req, res, sessionId, code) {
  const { rows } = await query(
    `SELECT * FROM challenges WHERE session_id = $1 AND kind = 'login_email' AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
    [sessionId],
  );
  const c = rows[0];
  if (!c) return { error: 'expired' };
  if (c.attempts >= MAX_ATTEMPTS) return { error: 'too_many' };
  if (!safeEqual(c.code_hash, codeHash(c.id, code))) {
    await query(`UPDATE challenges SET attempts = attempts + 1 WHERE id = $1`, [c.id]);
    return { error: c.attempts + 1 >= MAX_ATTEMPTS ? 'too_many' : 'invalid' };
  }
  const r = await afterEmail(req, res, c);
  if (!r.next) await trustBrowser(req, res, r.user.id);
  return r;
}

/** The emailed button, pressed in any browser. Finishes the email step of the session that asked for it. */
export async function confirmByLink(req, res, token) {
  const { rows } = await query(
    `SELECT c.*, s.pending FROM challenges c JOIN sessions s ON s.id = c.session_id
      WHERE c.link_hash = $1 AND c.kind = 'login_email' AND c.used_at IS NULL AND c.expires_at > now() AND s.revoked_at IS NULL`,
    [sha256(String(token))],
  );
  const c = rows[0];
  if (!c || c.pending !== 'email') return { error: 'expired' };
  const r = await afterEmail(req, res, c);
  const sameBrowser = req.sessionId === c.session_id;
  if (sameBrowser && !r.next) await trustBrowser(req, res, r.user.id);
  return { ...r, sameBrowser };
}

/** Text a code for the two-factor step. */
export async function sendLoginSms(user, sessionId) {
  if (!user.sms_2fa_at || !user.phone) return { error: 'no_phone' };
  const recent = await query(`SELECT created_at FROM challenges WHERE session_id = $1 AND kind = 'login_sms' ORDER BY created_at DESC LIMIT 1`, [sessionId]);
  if (recent.rows[0] && Date.now() - new Date(recent.rows[0].created_at).getTime() < 30000) return { throttled: true };
  const code = randomCode();
  const id = crypto.randomUUID();
  await query(`UPDATE challenges SET used_at = now() WHERE session_id = $1 AND kind = 'login_sms' AND used_at IS NULL`, [sessionId]);
  await query(
    `INSERT INTO challenges (id, user_id, session_id, kind, code_hash, target, expires_at) VALUES ($1, $2, $3, 'login_sms', $4, $5, now() + interval '10 minutes')`,
    [id, user.id, sessionId, codeHash(id, code), user.phone],
  );
  await sendSms(user.phone, `${code} is your AI Scanner sign-in code. Don't share it with anyone.`);
  return { sent: true, phone: maskPhone(user.phone) };
}

/** Second factor. method: 'totp' | 'sms' | 'backup'. Returns { ok } or { error }. */
export async function checkSecondFactor(req, res, pendingSession, { method, code, remember }) {
  const user = await getUser(pendingSession.id);
  const { rows: s } = await query(`SELECT pending FROM sessions WHERE id = $1`, [pendingSession.sessionId]);
  if (s[0]?.pending !== '2fa') return { error: 'wrong_step' };
  let ok = false;
  if (method === 'totp' && user.totp_enabled_at) {
    const step = verifyTotp(open(user.totp_secret_enc), code, { lastStep: user.totp_last_step === null ? null : Number(user.totp_last_step) });
    if (step !== null) {
      await query(`UPDATE users SET totp_last_step = $2 WHERE id = $1`, [user.id, step]);
      ok = true;
    }
  } else if (method === 'sms') {
    const { rows } = await query(
      `SELECT * FROM challenges WHERE session_id = $1 AND kind = 'login_sms' AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
      [pendingSession.sessionId],
    );
    const c = rows[0];
    if (c && c.attempts < MAX_ATTEMPTS) {
      if (safeEqual(c.code_hash, codeHash(c.id, code))) {
        await query(`UPDATE challenges SET used_at = now() WHERE id = $1`, [c.id]);
        ok = true;
      } else await query(`UPDATE challenges SET attempts = attempts + 1 WHERE id = $1`, [c.id]);
    } else if (!c) return { error: 'expired' };
  } else if (method === 'backup') {
    const h = sha256(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    const { rowCount } = await query(`UPDATE users SET backup_codes = array_remove(backup_codes, $2) WHERE id = $1 AND $2 = ANY(backup_codes)`, [user.id, h]);
    ok = rowCount > 0;
  }
  if (!ok) {
    await logEvent(req, 'two_factor_failed', { userId: user.id });
    // Five wrong codes end this sign-in attempt; they start again from the password / social button.
    const { rows } = await query(`SELECT count(*)::int AS n FROM auth_events WHERE user_id = $1 AND type = 'two_factor_failed' AND created_at > now() - interval '15 minutes'`, [user.id]);
    if (rows[0].n >= MAX_ATTEMPTS) {
      await query(`UPDATE sessions SET revoked_at = now() WHERE id = $1`, [pendingSession.sessionId]);
      return { error: 'too_many' };
    }
    return { error: 'invalid' };
  }
  await setSessionPending(pendingSession.sessionId, null);
  if (remember) await trustBrowser(req, res, user.id);
  await logEvent(req, `two_factor_${method}`, { userId: user.id });
  return { ok: true, user };
}

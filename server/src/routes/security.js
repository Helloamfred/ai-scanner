// Two-factor settings for the signed-in user (subscribers and admins): authenticator app, SMS, backup codes.
import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { query } from '../db.js';
import { open, seal } from '../lib/secretbox.js';
import { ah, HttpError, randomCode, safeEqual, sha256 } from '../lib/util.js';
import { requireAuth, requireVerified } from '../middleware/guards.js';
import { getUser, methodsFor } from '../services/login.js';
import { logEvent } from '../services/sessions.js';
import { maskPhone, normalizePhone, sendSms } from '../services/sms.js';
import { newSecret, otpauthUrl, verifyTotp } from '../services/totp.js';

export const securityRouter = Router();
securityRouter.use(requireAuth, requireVerified);
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, skip: () => config.isTest, standardHeaders: 'draft-7', legacyHeaders: false });

const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const backupCode = () => Array.from(crypto.randomBytes(8), (b) => ALNUM[b % ALNUM.length]).join('').replace(/^(.{4})/, '$1-');
const normBackup = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function newBackupCodes(userId) {
  const codes = Array.from({ length: 10 }, backupCode);
  await query(`UPDATE users SET backup_codes = $2 WHERE id = $1`, [userId, codes.map((c) => sha256(normBackup(c)))]);
  return codes;
}
function status(u) {
  return {
    ...methodsFor(u),
    phoneVerified: Boolean(u.phone_verified_at),
    backupLeft: (u.backup_codes || []).length,
    smsAvailable: Boolean(config.sms.provider) || !config.isProd,
    hasPassword: Boolean(u.password_hash),
  };
}

/** Changing 2FA needs proof it's really them: the password, a current authenticator code, or a backup code. */
async function proveIdentity(u, { password, code }) {
  if (password && u.password_hash && (await bcrypt.compare(String(password), u.password_hash))) return true;
  if (code && u.totp_enabled_at && verifyTotp(open(u.totp_secret_enc), code) !== null) return true;
  if (code && (u.backup_codes || []).includes(sha256(normBackup(code)))) {
    await query(`UPDATE users SET backup_codes = array_remove(backup_codes, $2) WHERE id = $1`, [u.id, sha256(normBackup(code))]);
    return true;
  }
  throw new HttpError(400, 'NOT_CONFIRMED', u.password_hash ? 'Enter your password (or a current 6-digit code) to confirm.' : 'Enter a current code from your authenticator app or a backup code.');
}

securityRouter.get('/', ah(async (req, res) => res.json(status(await getUser(req.user.id)))));

// Authenticator app: 1) get a secret + QR, 2) type the first code to switch it on.
securityRouter.post(
  '/totp/setup',
  ah(async (req, res) => {
    const secret = newSecret();
    await query(`UPDATE users SET totp_pending_enc = $2 WHERE id = $1`, [req.user.id, seal(secret)]);
    res.json({ secret: secret.replace(/(.{4})/g, '$1 ').trim(), otpauthUrl: otpauthUrl({ issuer: 'AI Scanner', account: req.user.email, secret }) });
  }),
);
securityRouter.post(
  '/totp/enable',
  limiter,
  ah(async (req, res) => {
    const u = await getUser(req.user.id);
    if (!u.totp_pending_enc) throw new HttpError(400, 'NO_SETUP', 'Start the setup again.');
    const step = verifyTotp(open(u.totp_pending_enc), req.body?.code);
    if (step === null) throw new HttpError(400, 'INVALID_CODE', "That code doesn't match. Check the time on your phone is set automatically, then try the newest code.");
    await query(
      `UPDATE users SET totp_secret_enc = totp_pending_enc, totp_pending_enc = NULL, totp_enabled_at = now(), totp_last_step = $2 WHERE id = $1`,
      [u.id, step],
    );
    const backupCodes = (u.backup_codes || []).length ? null : await newBackupCodes(u.id);
    await logEvent(req, 'two_factor_app_on', { userId: u.id });
    res.json({ ...status(await getUser(u.id)), backupCodes });
  }),
);

// Text messages: 1) send a code to the number, 2) type it to switch SMS codes on.
securityRouter.post(
  '/phone',
  limiter,
  ah(async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) throw new HttpError(400, 'INVALID_PHONE', 'Enter your number like 0712 345 678, or with the country code, like +44 7700 900123.');
    const recent = await query(`SELECT created_at FROM challenges WHERE user_id = $1 AND kind = 'phone_verify' ORDER BY created_at DESC LIMIT 1`, [req.user.id]);
    if (recent.rows[0] && Date.now() - new Date(recent.rows[0].created_at).getTime() < 30000) throw new HttpError(429, 'TOO_SOON', 'Wait half a minute before asking for another code.');
    const code = randomCode();
    const id = crypto.randomUUID();
    await query(`UPDATE challenges SET used_at = now() WHERE user_id = $1 AND kind = 'phone_verify' AND used_at IS NULL`, [req.user.id]);
    await query(
      `INSERT INTO challenges (id, user_id, kind, code_hash, target, expires_at) VALUES ($1, $2, 'phone_verify', $3, $4, now() + interval '10 minutes')`,
      [id, req.user.id, sha256(`${id}:${code}`), phone],
    );
    await sendSms(phone, `${code} is your AI Scanner code to turn on text-message sign-in codes.`);
    res.json({ sent: true, phone: maskPhone(phone) });
  }),
);
securityRouter.post(
  '/phone/verify',
  limiter,
  ah(async (req, res) => {
    const { rows } = await query(
      `SELECT * FROM challenges WHERE user_id = $1 AND kind = 'phone_verify' AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
      [req.user.id],
    );
    const c = rows[0];
    if (!c) throw new HttpError(400, 'CODE_EXPIRED', 'That code has expired. Send a new one.');
    if (c.attempts >= 5) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong tries. Send a new code.');
    if (!safeEqual(c.code_hash, sha256(`${c.id}:${String(req.body?.code || '').replace(/\D/g, '')}`))) {
      await query(`UPDATE challenges SET attempts = attempts + 1 WHERE id = $1`, [c.id]);
      throw new HttpError(400, 'INVALID_CODE', "That code isn't right.");
    }
    await query(`UPDATE challenges SET used_at = now() WHERE id = $1`, [c.id]);
    await query(`UPDATE users SET phone = $2, phone_verified_at = now(), sms_2fa_at = now() WHERE id = $1`, [req.user.id, c.target]);
    const u = await getUser(req.user.id);
    const backupCodes = (u.backup_codes || []).length ? null : await newBackupCodes(u.id);
    await logEvent(req, 'two_factor_sms_on', { userId: u.id });
    res.json({ ...status(await getUser(u.id)), backupCodes });
  }),
);

securityRouter.post(
  '/disable',
  limiter,
  ah(async (req, res) => {
    const u = await getUser(req.user.id);
    const method = req.body?.method;
    if (!['totp', 'sms'].includes(method)) throw new HttpError(400, 'INVALID', 'Choose totp or sms.');
    await proveIdentity(u, req.body || {});
    if (method === 'totp') await query(`UPDATE users SET totp_secret_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1`, [u.id]);
    else await query(`UPDATE users SET sms_2fa_at = NULL WHERE id = $1`, [u.id]);
    const after = await getUser(u.id);
    if (!after.totp_enabled_at && !after.sms_2fa_at) await query(`UPDATE users SET backup_codes = '{}' WHERE id = $1`, [u.id]);
    await logEvent(req, method === 'totp' ? 'two_factor_app_off' : 'two_factor_sms_off', { userId: u.id });
    res.json(status(await getUser(u.id)));
  }),
);

securityRouter.post(
  '/backup-codes',
  limiter,
  ah(async (req, res) => {
    const u = await getUser(req.user.id);
    if (!u.totp_enabled_at && !u.sms_2fa_at) throw new HttpError(400, 'NO_2FA', 'Turn on two-factor first.');
    await proveIdentity(u, req.body || {});
    const backupCodes = await newBackupCodes(u.id);
    res.json({ ...status(await getUser(u.id)), backupCodes });
  }),
);

// Forget every remembered browser (they'll be asked for the email confirmation / second factor again).
securityRouter.post(
  '/forget-browsers',
  ah(async (req, res) => {
    const { rowCount } = await query(`DELETE FROM trusted_browsers WHERE user_id = $1`, [req.user.id]);
    res.json({ forgotten: rowCount });
  }),
);

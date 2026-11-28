import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { query, tx } from '../db.js';
import { randomCode, randomToken, sha256, safeEqual } from '../lib/util.js';
import { sendEmail, templates } from './email.js';
import { revokeAllSessions } from './sessions.js';

const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const hashCode = (userId, code) => sha256(`${userId}:${code}`);

/** Email a fresh 6-digit code. Returns { sent } or { throttled, retryInSeconds }. */
export async function issueVerifyCode(user) {
  const { rows } = await query(
    `SELECT created_at FROM email_codes WHERE user_id = $1 AND purpose = 'verify' ORDER BY created_at DESC LIMIT 1`,
    [user.id],
  );
  if (rows[0]) {
    const age = Date.now() - new Date(rows[0].created_at).getTime();
    if (age < RESEND_COOLDOWN_MS) {
      return { throttled: true, retryInSeconds: Math.ceil((RESEND_COOLDOWN_MS - age) / 1000) };
    }
  }
  const code = randomCode();
  await tx(async (db) => {
    await db.query(`UPDATE email_codes SET used_at = now() WHERE user_id = $1 AND purpose = 'verify' AND used_at IS NULL`, [user.id]);
    await db.query(
      `INSERT INTO email_codes (user_id, purpose, code_hash, expires_at) VALUES ($1, 'verify', $2, now() + interval '15 minutes')`,
      [user.id, hashCode(user.id, code)],
    );
  });
  await sendEmail(templates.verifyCode(user.email, code));
  return { sent: true };
}

/** Returns 'ok' | 'invalid' | 'expired' | 'too_many'. */
export async function checkVerifyCode(userId, code) {
  const { rows } = await query(
    `SELECT id, code_hash, attempts FROM email_codes
      WHERE user_id = $1 AND purpose = 'verify' AND used_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return 'expired';
  if (row.attempts >= MAX_ATTEMPTS) return 'too_many';
  if (!safeEqual(row.code_hash, hashCode(userId, String(code)))) {
    await query(`UPDATE email_codes SET attempts = attempts + 1 WHERE id = $1`, [row.id]);
    return row.attempts + 1 >= MAX_ATTEMPTS ? 'too_many' : 'invalid';
  }
  await tx(async (db) => {
    await db.query(`UPDATE email_codes SET used_at = now() WHERE id = $1`, [row.id]);
    await db.query(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1`, [userId]);
  });
  return 'ok';
}

/** Emails a reset link if the account exists. Always resolves the same way to avoid leaking which emails exist. */
export async function issueResetLink(email) {
  const { rows } = await query(`SELECT id, email FROM users WHERE lower(email) = $1`, [email]);
  const user = rows[0];
  if (!user) return;
  const token = randomToken(32);
  await query(`UPDATE email_codes SET used_at = now() WHERE user_id = $1 AND purpose = 'reset' AND used_at IS NULL`, [user.id]);
  await query(
    `INSERT INTO email_codes (user_id, purpose, code_hash, expires_at) VALUES ($1, 'reset', $2, now() + interval '1 hour')`,
    [user.id, sha256(token)],
  );
  await sendEmail(templates.resetLink(user.email, `${config.appUrl}/reset-password?token=${encodeURIComponent(token)}`));
}

/** Returns the user id on success, or null if the token is invalid/expired. */
export async function resetPassword(token, newPassword) {
  const { rows } = await query(
    `SELECT id, user_id FROM email_codes
      WHERE code_hash = $1 AND purpose = 'reset' AND used_at IS NULL AND expires_at > now()`,
    [sha256(String(token))],
  );
  const row = rows[0];
  if (!row) return null;
  const hash = await bcrypt.hash(newPassword, 12);
  await tx(async (db) => {
    await db.query(`UPDATE email_codes SET used_at = now() WHERE id = $1`, [row.id]);
    // Opening the emailed link proves they own the address.
    await db.query(
      `UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1`,
      [row.user_id, hash],
    );
  });
  await revokeAllSessions(row.user_id);
  return row.user_id;
}

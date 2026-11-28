import { config } from '../config.js';
import { query } from '../db.js';
import { SESSION_COOKIE, setSessionCookie, clearSessionCookie } from '../lib/cookies.js';
import { randomToken, sha256 } from '../lib/util.js';

/**
 * pending: null for a full sign-in, or 'email' / '2fa' while the session waits for the email
 * confirmation or the second factor. A pending session can't do anything but finish signing in.
 */
export async function createSession(req, res, userId, { pending = null } = {}) {
  const token = randomToken(32);
  // Half-finished sign-ins expire quickly.
  const ms = pending ? 30 * 60 * 1000 : config.sessionDays * 24 * 60 * 60 * 1000;
  const expires = new Date(Date.now() + ms);
  const { rows } = await query(
    `INSERT INTO sessions (user_id, token_hash, user_agent, ip, expires_at, pending) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, sha256(token), (req.get('user-agent') || '').slice(0, 300) || null, req.ip || null, expires, pending],
  );
  setSessionCookie(res, token, pending ? new Date(Date.now() + config.sessionDays * 24 * 60 * 60 * 1000) : expires);
  return rows[0].id;
}

/** Finish (or move along) a pending sign-in: 'email' → '2fa' → signed in. */
export async function setSessionPending(sessionId, pending) {
  const expires = pending ? new Date(Date.now() + 30 * 60 * 1000) : new Date(Date.now() + config.sessionDays * 24 * 60 * 60 * 1000);
  await query(`UPDATE sessions SET pending = $2, expires_at = $3 WHERE id = $1`, [sessionId, pending, expires]);
}

export async function revokeSession(req, res) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) await query(`UPDATE sessions SET revoked_at = now() WHERE token_hash = $1`, [sha256(token)]);
  clearSessionCookie(res);
}

export async function revokeOtherSessions(userId, keepSessionId) {
  await query(
    `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND id <> $2`,
    [userId, keepSessionId],
  );
}

export async function revokeAllSessions(userId) {
  await query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
}

// Middleware: attaches req.user when the session cookie is valid.
export async function loadSession(req, res, next) {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return next();
    const { rows } = await query(
      `SELECT s.id AS session_id, s.pending, u.id, u.email, u.email_verified_at, u.role, (u.password_hash IS NOT NULL) AS has_password
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
      [sha256(token)],
    );
    if (rows[0]?.pending) {
      // Half signed in: only the confirm / two-factor endpoints look at this.
      req.pending = { ...rows[0], sessionId: rows[0].session_id };
      req.sessionId = rows[0].session_id;
    } else if (rows[0]) {
      req.user = rows[0];
      req.sessionId = rows[0].session_id;
      query(`UPDATE sessions SET last_seen_at = now() WHERE id = $1`, [req.sessionId]).catch(() => {});
    } else {
      clearSessionCookie(res);
    }
    next();
  } catch (err) {
    next(err);
  }
}

export async function logEvent(req, type, { userId = null, email = null } = {}) {
  await query(`INSERT INTO auth_events (user_id, email, type, ip, user_agent) VALUES ($1, $2, $3, $4, $5)`, [
    userId,
    email,
    type,
    req.ip || null,
    (req.get('user-agent') || '').slice(0, 300) || null,
  ]).catch((err) => console.error('[auth_events]', err.message));
}

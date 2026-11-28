import { Router } from 'express';
import { config } from '../config.js';
import { query, tx } from '../db.js';
import { getDeviceToken } from '../lib/cookies.js';
import { ah, deviceLabel, HttpError, sha256 } from '../lib/util.js';
import { requireAuth, requireSubscription, requireVerified } from '../middleware/guards.js';
import { getAccess } from '../services/access.js';
import { sendEmail, templates } from '../services/email.js';
import { logEvent, revokeOtherSessions } from '../services/sessions.js';

export const devicesRouter = Router();
devicesRouter.use(requireAuth, requireVerified, requireSubscription);

async function accessFor(req, res) {
  const { rows } = await query(
    `SELECT id, email, email_verified_at, role, (password_hash IS NOT NULL) AS has_password FROM users WHERE id = $1`,
    [req.user.id],
  );
  return getAccess(rows[0], getDeviceToken(req, res));
}

// Lock the subscription to this browser. Fails if another device is already active.
devicesRouter.post(
  '/activate',
  ah(async (req, res) => {
    const token = getDeviceToken(req, res, { create: true });
    const tokenHash = sha256(token);
    const label = deviceLabel(req.get('user-agent'));

    const result = await tx(async (db) => {
      await db.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [req.user.id]); // serialize per user
      const { rows } = await db.query(`SELECT id, token_hash FROM devices WHERE user_id = $1 AND revoked_at IS NULL`, [req.user.id]);
      if (rows[0]) return rows[0].token_hash === tokenHash ? 'already' : 'taken';
      await db.query(`INSERT INTO devices (user_id, token_hash, label) VALUES ($1, $2, $3)`, [req.user.id, tokenHash, label]);
      return 'activated';
    });

    if (result === 'taken') {
      throw new HttpError(409, 'DEVICE_LIMIT', 'This subscription is already active on another device.');
    }
    if (result === 'activated') await logEvent(req, 'device_activated', { userId: req.user.id });
    res.json(await accessFor(req, res));
  }),
);

// Move the subscription to this browser. The old device is revoked and its sessions signed out.
devicesRouter.post(
  '/switch',
  ah(async (req, res) => {
    const token = getDeviceToken(req, res, { create: true });
    const tokenHash = sha256(token);
    const label = deviceLabel(req.get('user-agent'));

    await tx(async (db) => {
      await db.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [req.user.id]);
      const current = await db.query(`SELECT id, token_hash FROM devices WHERE user_id = $1 AND revoked_at IS NULL`, [req.user.id]);
      if (current.rows[0]?.token_hash === tokenHash) return; // already this device

      const recent = await db.query(
        `SELECT count(*)::int AS n FROM devices WHERE user_id = $1 AND revoked_at > now() - interval '30 days'`,
        [req.user.id],
      );
      if (recent.rows[0].n >= config.maxDeviceSwitches) {
        throw new HttpError(
          429,
          'SWITCH_LIMIT',
          `You can switch devices ${config.maxDeviceSwitches} times every 30 days. Contact support if you need help.`,
        );
      }
      await db.query(`UPDATE devices SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [req.user.id]);
      await db.query(`INSERT INTO devices (user_id, token_hash, label) VALUES ($1, $2, $3)`, [req.user.id, tokenHash, label]);
    });

    await revokeOtherSessions(req.user.id, req.sessionId);
    await sendEmail(templates.deviceSwitched(req.user.email, label));
    await logEvent(req, 'device_switched', { userId: req.user.id });
    res.json(await accessFor(req, res));
  }),
);

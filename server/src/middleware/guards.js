import { config } from '../config.js';
import { query } from '../db.js';
import { safeEqual } from '../lib/util.js';
import { getDeviceToken } from '../lib/cookies.js';
import { getDeviceStatus, getSubscription, isSubscriptionActive, resolveRole } from '../services/access.js';

const fail = (res, status, error, message) => res.status(status).json({ error, message });

export function requireAuth(req, res, next) {
  if (!req.user) return fail(res, 401, 'NOT_AUTHENTICATED', 'Please sign in.');
  next();
}

export function requireVerified(req, res, next) {
  if (!req.user?.email_verified_at) return fail(res, 403, 'EMAIL_NOT_VERIFIED', 'Verify your email first.');
  next();
}

export async function requireSubscription(req, res, next) {
  try {
    const sub = await getSubscription(req.user.id);
    if (!isSubscriptionActive(sub)) return fail(res, 402, 'SUBSCRIPTION_REQUIRED', 'An active subscription is required.');
    req.subscription = sub;
    next();
  } catch (err) {
    next(err);
  }
}

// Only the one activated device may use the scanner.
export async function requireThisDevice(req, res, next) {
  try {
    const device = await getDeviceStatus(req.user.id, getDeviceToken(req, res));
    if (device.status === 'none') return fail(res, 403, 'DEVICE_NOT_ACTIVATED', 'Activate this device first.');
    if (device.status === 'other') {
      return fail(res, 403, 'DEVICE_LIMIT', 'This subscription is active on another device.');
    }
    query(`UPDATE devices SET last_seen_at = now() WHERE id = $1`, [device.id]).catch(() => {});
    req.device = device;
    next();
  } catch (err) {
    next(err);
  }
}

export const requirePaidDevice = [requireAuth, requireVerified, requireSubscription, requireThisDevice];

/**
 * Admin console and the desk. Two ways in:
 *  - a signed-in, verified account with the admin role (people), or
 *  - the x-admin-key header (scripts and external pipelines), when ADMIN_API_KEY is set.
 */
export async function requireAdmin(req, res, next) {
  try {
    const key = req.get('x-admin-key');
    if (key) {
      if (config.adminApiKey && safeEqual(key, config.adminApiKey)) {
        req.adminVia = 'key';
        return next();
      }
      return fail(res, 401, 'BAD_ADMIN_KEY', 'Wrong admin key.');
    }
    if (!req.user) return fail(res, 401, 'NOT_AUTHENTICATED', 'Please sign in.');
    if (!req.user.email_verified_at || (await resolveRole(req.user)) !== 'admin') {
      return fail(res, 403, 'NOT_ADMIN', 'This account is not an admin.');
    }
    req.adminVia = 'session';
    next();
  } catch (err) {
    next(err);
  }
}

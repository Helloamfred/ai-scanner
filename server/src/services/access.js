import { config } from '../config.js';
import { query } from '../db.js';
import { sha256, safeEqual } from '../lib/util.js';

const ACTIVE_STATUSES = new Set(['active', 'trialing']);

export async function getSubscription(userId) {
  const { rows } = await query(`SELECT * FROM subscriptions WHERE user_id = $1`, [userId]);
  return rows[0] || null;
}

export function isSubscriptionActive(sub) {
  if (!sub || !ACTIVE_STATUSES.has(sub.status)) return false;
  return !sub.current_period_end || new Date(sub.current_period_end) > new Date();
}

/** status: 'none' (no device yet) | 'this' (this browser is the locked device) | 'other' (locked to another device) */
export async function getDeviceStatus(userId, deviceToken) {
  const { rows } = await query(
    `SELECT id, token_hash, label, activated_at FROM devices WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );
  const device = rows[0];
  if (!device) return { status: 'none' };
  if (deviceToken && safeEqual(device.token_hash, sha256(deviceToken))) {
    return { status: 'this', id: device.id, label: device.label, activatedAt: device.activated_at };
  }
  return { status: 'other', label: device.label };
}

/**
 * Admin role: stored on the user, and granted automatically to verified accounts listed in ADMIN_EMAILS.
 * Returns 'admin' or 'user'.
 */
export async function resolveRole(user) {
  let role = user.role || 'user';
  const verified = Boolean(user.email_verified_at);
  if (role !== 'admin' && verified && config.adminEmails.includes(String(user.email).toLowerCase())) {
    await query(`UPDATE users SET role = 'admin' WHERE id = $1`, [user.id]);
    role = 'admin';
  }
  return role;
}

/** Everything the frontend needs to decide which screen to show. */
export async function getAccess(user, deviceToken) {
  const role = await resolveRole(user);
  const sub = await getSubscription(user.id);
  const active = isSubscriptionActive(sub);
  const device = active ? await getDeviceStatus(user.id, deviceToken) : { status: 'none' };
  const verified = Boolean(user.email_verified_at);

  // After activation, send them to pick Telegram / Discord until at least one is connected.
  let channelLinked = true;
  if (active && device.status === 'this' && (config.channels.telegram || config.channels.discord)) {
    const { rows } = await query(`SELECT 1 FROM delivery_links WHERE user_id = $1 LIMIT 1`, [user.id]);
    channelLinked = rows.length > 0;
  }

  let next = 'dashboard';
  // Admins skip the paywall and the one-device lock: they run the desk from phone and computer.
  if (role === 'admin' && verified) next = 'admin';
  else if (!verified) next = 'verify';
  else if (!active) next = 'plans';
  else if (device.status === 'none') next = 'activate';
  else if (device.status === 'other') next = 'device-blocked';
  else if (!channelLinked) next = 'connect';

  return {
    user: { id: user.id, email: user.email, emailVerified: verified, hasPassword: Boolean(user.has_password), role },
    subscription: {
      active,
      status: sub?.status || 'none',
      plan: sub?.plan || null,
      provider: sub?.provider || null,
      currentPeriodEnd: sub?.current_period_end || null,
      // Card subscriptions renew automatically and are managed in Stripe's portal.
      canManage: Boolean(sub?.stripe_customer_id) && sub?.provider === 'stripe',
      // M-Pesa / crypto are prepaid: the user can pay again to add more time.
      canExtend: active && sub?.provider !== 'stripe',
    },
    device: { status: device.status, label: device.label || null },
    channels: config.channels,
    next,
  };
}

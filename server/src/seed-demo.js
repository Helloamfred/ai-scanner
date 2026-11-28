// Demo logins for trying the site:            npm run seed:demo
// Remove them again:                          npm run seed:demo -- --remove
//
// Creates (or resets) two verified accounts:
//   admin    admin@aiscanner.demo   / AdminDemo#2026   (opens /admin)
//   trader   trader@aiscanner.demo  / TraderDemo#2026  (yearly plan, ready to activate a device)
// Set DEMO_ADMIN_PASSWORD / DEMO_USER_PASSWORD to use your own passwords.
// Refuses to run when NODE_ENV=production, because anyone who reads this file knows the passwords.
// Pass --i-know-this-is-production to override (then change both passwords right away).
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool, query } from './db.js';

export const DEMO_ACCOUNTS = [
  { role: 'admin', email: 'admin@aiscanner.demo', password: process.env.DEMO_ADMIN_PASSWORD || 'AdminDemo#2026' },
  { role: 'user', email: 'trader@aiscanner.demo', password: process.env.DEMO_USER_PASSWORD || 'TraderDemo#2026' },
];

const remove = process.argv.includes('--remove');
if (process.env.NODE_ENV === 'production' && !remove && !process.argv.includes('--i-know-this-is-production')) {
  console.error('Not creating demo logins on production: their passwords are public. Use npm run admin:grant for real admins.');
  process.exit(1);
}

if (remove) {
  const { rowCount } = await query(`DELETE FROM users WHERE lower(email) = ANY($1)`, [DEMO_ACCOUNTS.map((a) => a.email)]);
  console.log(`Removed ${rowCount} demo account${rowCount === 1 ? '' : 's'}.`);
} else {
  for (const a of DEMO_ACCOUNTS) {
    const hash = await bcrypt.hash(a.password, 12);
    const { rows } = await query(
      `INSERT INTO users (email, password_hash, email_verified_at, role) VALUES ($1, $2, now(), $3)
       ON CONFLICT (lower(email)) DO UPDATE SET password_hash = $2, email_verified_at = COALESCE(users.email_verified_at, now()), role = $3, updated_at = now()
       RETURNING id`,
      [a.email, hash, a.role],
    );
    const id = rows[0].id;
    // Fresh start each run: no 2FA, no trusted browsers, no old sessions.
    await query(`UPDATE users SET totp_secret_enc = NULL, totp_pending_enc = NULL, totp_enabled_at = NULL, sms_2fa_at = NULL, backup_codes = '{}' WHERE id = $1`, [id]);
    await query(`DELETE FROM trusted_browsers WHERE user_id = $1`, [id]);
    await query(`DELETE FROM sessions WHERE user_id = $1`, [id]);
    if (a.role === 'user') {
      await query(
        `INSERT INTO subscriptions (user_id, plan, provider, status, current_period_end, updated_at) VALUES ($1, 'yearly', 'admin', 'active', now() + interval '365 days', now())
         ON CONFLICT (user_id) DO UPDATE SET plan = 'yearly', provider = 'admin', status = 'active', current_period_end = now() + interval '365 days', updated_at = now()`,
        [id],
      );
      await query(`UPDATE devices SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
    }
  }
  console.log('Demo logins ready:\n');
  for (const a of DEMO_ACCOUNTS) console.log(`  ${a.role === 'admin' ? 'Admin     ' : 'Subscriber'}  ${a.email.padEnd(24)} ${a.password}`);
  console.log('\nAdmin signs in at /admin/login, the subscriber at /login.');
}
await pool.end();

// Make an existing account an admin:   npm run admin:grant -- you@example.com
// Remove admin access:                  npm run admin:grant -- you@example.com --remove
import 'dotenv/config';
import { pool, query } from './db.js';

const email = (process.argv[2] || '').trim().toLowerCase();
const remove = process.argv.includes('--remove');
if (!email || !email.includes('@')) {
  console.error('Usage: npm run admin:grant -- you@example.com [--remove]');
  process.exit(1);
}
const { rows } = await query(`UPDATE users SET role = $2 WHERE lower(email) = $1 RETURNING email, role, email_verified_at`, [email, remove ? 'user' : 'admin']);
if (!rows[0]) {
  console.error(`No account with the email ${email}. Sign up on the website first, then run this again.`);
  process.exitCode = 1;
} else {
  console.log(`${rows[0].email} is now ${rows[0].role === 'admin' ? 'an admin' : 'a regular user'}.`);
  if (!rows[0].email_verified_at) console.log('Note: the email is not verified yet. Admin access starts once it is.');
}
await pool.end();

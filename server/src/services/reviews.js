import { config } from '../config.js';
import { query } from '../db.js';
import { HttpError } from '../lib/util.js';
import { getSubscription, isSubscriptionActive } from './access.js';

/** Only people who have actually paid can review ("verified subscriber"). */
export async function canReview(userId) {
  const sub = await getSubscription(userId);
  if (isSubscriptionActive(sub)) return true;
  if (sub?.stripe_subscription_id) return true; // paid by card at some point
  const { rows } = await query(
    `SELECT 1 FROM payments WHERE user_id = $1 AND status = 'paid' AND (provider <> 'mock' OR $2) LIMIT 1`,
    [userId, !config.isProd],
  );
  return rows.length > 0;
}

function clean(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, max);
}

export function validateReview(input) {
  const rating = Number(input.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'INVALID_REVIEW', 'Choose a rating from 1 to 5 stars.');
  const title = clean(input.title, 100);
  const body = clean(input.body, 2000);
  const displayName = clean(input.displayName, 40);
  const country = clean(input.country, 40) || null;
  if (title.length < 3) throw new HttpError(400, 'INVALID_REVIEW', 'Add a short title (at least 3 characters).');
  if (body.length < 20) throw new HttpError(400, 'INVALID_REVIEW', 'Tell people a bit more (at least 20 characters).');
  if (displayName.length < 2) throw new HttpError(400, 'INVALID_REVIEW', 'Add the name to show with your review.');
  if (/https?:\/\/|www\./i.test(`${title} ${body}`)) throw new HttpError(400, 'INVALID_REVIEW', 'Please leave links out of your review.');
  return { rating, title, body, displayName, country };
}

export function publicReview(r) {
  return {
    id: r.id,
    rating: r.rating,
    title: r.title,
    body: r.body,
    displayName: r.display_name,
    country: r.country,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    verified: true,
  };
}

export async function upsertReview(userId, input) {
  const v = validateReview(input);
  const status = config.reviewsAutoPublish ? 'published' : 'pending';
  const { rows } = await query(
    `INSERT INTO reviews (user_id, rating, title, body, display_name, country, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id) DO UPDATE SET
       rating = EXCLUDED.rating, title = EXCLUDED.title, body = EXCLUDED.body,
       display_name = EXCLUDED.display_name, country = EXCLUDED.country,
       status = EXCLUDED.status, updated_at = now()
     RETURNING *`,
    [userId, v.rating, v.title, v.body, v.displayName, v.country, status],
  );
  return rows[0];
}

export async function publishedReviews({ limit = 20, offset = 0 } = {}) {
  const summary = await query(
    `SELECT 
  CAST(COUNT(*) AS SIGNED) AS count, 
  CAST(ROUND(AVG(rating), 1) AS DOUBLE) AS average,
  CAST(COALESCE(SUM(CASE WHEN rating = 5 THEN 1 ELSE 0 END), 0) AS SIGNED) AS r5,
  CAST(COALESCE(SUM(CASE WHEN rating = 4 THEN 1 ELSE 0 END), 0) AS SIGNED) AS r4,
  CAST(COALESCE(SUM(CASE WHEN rating = 3 THEN 1 ELSE 0 END), 0) AS SIGNED) AS r3,
  CAST(COALESCE(SUM(CASE WHEN rating = 2 THEN 1 ELSE 0 END), 0) AS SIGNED) AS r2,
  CAST(COALESCE(SUM(CASE WHEN rating = 1 THEN 1 ELSE 0 END), 0) AS SIGNED) AS r1
FROM reviews 
WHERE status = 'published'`,
  );
  const list = await query(`SELECT * FROM reviews WHERE status = 'published' ORDER BY created_at DESC LIMIT $1 OFFSET $2`, [
    Math.min(Number(limit) || 20, 50),
    Math.max(Number(offset) || 0, 0),
  ]);
  const s = summary.rows[0];
  return {
    summary: { count: s.count, average: s.average, distribution: { 5: s.r5, 4: s.r4, 3: s.r3, 2: s.r2, 1: s.r1 } },
    reviews: list.rows.map(publicReview),
  };
}

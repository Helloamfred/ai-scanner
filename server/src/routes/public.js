import { Router } from 'express';
import { query } from '../db.js';
import { ah, HttpError } from '../lib/util.js';
import { requireAdmin, requireAuth, requireVerified } from '../middleware/guards.js';
import { canReview, publicReview, publishedReviews, upsertReview } from '../services/reviews.js';
import { createSignal, publicSignal, resolveSignal, trackRecord } from '../services/signals.js';
import { expireForSignal, fanOut } from '../services/execution.js';
import { issueAndSend } from '../services/tradecodes.js';

// ---------------------------------------------------------------------------
// Public: anyone can read these (website pages)
// ---------------------------------------------------------------------------
export const publicRouter = Router();

publicRouter.get(
  '/track-record',
  ah(async (req, res) => {
    const days = { '30d': 30, '90d': 90, '365d': 365 }[req.query.window] || null;
    res.set('Cache-Control', 'public, max-age=60');
    res.json(await trackRecord({ days }));
  }),
);

publicRouter.get(
  '/reviews',
  ah(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(await publishedReviews({ limit: req.query.limit, offset: req.query.offset }));
  }),
);

// ---------------------------------------------------------------------------
// Signed-in subscribers: their own review
// ---------------------------------------------------------------------------
export const reviewsRouter = Router();
reviewsRouter.use(requireAuth, requireVerified);

reviewsRouter.get(
  '/mine',
  ah(async (req, res) => {
    const { rows } = await query(`SELECT * FROM reviews WHERE user_id = $1`, [req.user.id]);
    res.json({
      eligible: await canReview(req.user.id),
      review: rows[0] ? { ...publicReview(rows[0]), status: rows[0].status } : null,
    });
  }),
);

reviewsRouter.put(
  '/mine',
  ah(async (req, res) => {
    if (!(await canReview(req.user.id))) throw new HttpError(403, 'NOT_ELIGIBLE', 'Reviews are for subscribers. Subscribe first, then share your experience.');
    const row = await upsertReview(req.user.id, req.body || {});
    res.json({ review: { ...publicReview(row), status: row.status } });
  }),
);

reviewsRouter.delete(
  '/mine',
  ah(async (req, res) => {
    await query(`DELETE FROM reviews WHERE user_id = $1`, [req.user.id]);
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------------------
// Admin: signed-in admins (the admin console and desk), or scripts sending  x-admin-key: <ADMIN_API_KEY>
// ---------------------------------------------------------------------------
export const adminRouter = Router();

adminRouter.use(requireAdmin);

// Log a new signal. Send an array to log several at once.
adminRouter.post(
  '/signals',
  ah(async (req, res) => {
    const items = Array.isArray(req.body) ? req.body : [req.body || {}];
    if (items.length > 500) throw new HttpError(400, 'TOO_MANY', 'Send at most 500 signals per request.');
    const out = [];
    for (const item of items) {
      const { signal, created } = await createSignal(item);
      // New signal: create trade requests for subscribers who turned on auto-execution.
      const tradeRequests = created ? await fanOut(signal).catch((err) => (console.error('[fanOut]', err.message), 0)) : 0;
      // Code-locked signal: personal trade codes go out by DM in the background.
      if (created && signal.premium) setImmediate(() => issueAndSend(signal).catch((err) => console.error('[codes]', err.message)));
      out.push({ ...publicSignal(signal), created, tradeRequests });
    }
    res.status(201).json(Array.isArray(req.body) ? { signals: out } : { signal: out[0] });
  }),
);

// Close a signal: { status: "win" | "loss" | "expired" | "cancelled", closePrice?, resultPips?, resolvedAt? }
// :id can be our id or your externalId.
adminRouter.post(
  '/signals/:id/resolve',
  ah(async (req, res) => {
    const signal = await resolveSignal(req.params.id, req.body || {});
    await expireForSignal(signal.id); // nobody can approve a trade on a signal that has closed
    res.json({ signal: publicSignal(signal) });
  }),
);

adminRouter.get(
  '/signals',
  ah(async (req, res) => {
    const status = req.query.status || 'open';
    const { rows } = await query(`SELECT * FROM signals WHERE status = $1 ORDER BY issued_at DESC LIMIT 500`, [status]);
    res.json({ signals: rows.map((s) => publicSignal(s)) });
  }),
);

adminRouter.get(
  '/reviews',
  ah(async (req, res) => {
    const status = ['pending', 'published', 'hidden'].includes(req.query.status) ? req.query.status : 'pending';
    const { rows } = await query(
      `SELECT r.*, u.email FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.status = $1 ORDER BY r.created_at DESC LIMIT 200`,
      [status],
    );
    res.json({ reviews: rows.map((r) => ({ ...publicReview(r), status: r.status, email: r.email })) });
  }),
);

adminRouter.post(
  '/reviews/:id',
  ah(async (req, res) => {
    const status = req.body?.status;
    if (!['published', 'hidden', 'pending'].includes(status)) throw new HttpError(400, 'INVALID_STATUS', 'status must be published, hidden or pending.');
    const { rows } = await query(`UPDATE reviews SET status = $2, updated_at = now() WHERE id::text = $1 RETURNING *`, [String(req.params.id), status]);
    if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Review not found.');
    res.json({ review: { ...publicReview(rows[0]), status: rows[0].status } });
  }),
);

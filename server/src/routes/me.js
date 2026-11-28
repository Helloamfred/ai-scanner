import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../db.js';
import { ah, HttpError, validatePassword } from '../lib/util.js';
import { requireAuth, requirePaidDevice } from '../middleware/guards.js';
import { getSubscription } from '../services/access.js';
import { publicPayment } from '../services/payments.js';
import { logEvent, revokeOtherSessions } from '../services/sessions.js';
import { subscriberSignal } from '../services/signals.js';

// The signed-in subscriber's own account area ("My subscription").
export const meRouter = Router();

const rate = (w, l) => (w + l > 0 ? Math.round((w / (w + l)) * 1000) / 10 : null);

// Stat strip: plan, channels, and the last 30 days of signals.
meRouter.get(
  '/overview',
  ...requirePaidDevice,
  ah(async (req, res) => {
    const sub = await getSubscription(req.user.id);
    const s = await query(
      `SELECT count(*)::int AS sent,
              count(*) FILTER (WHERE status = 'open')::int AS open,
              count(*) FILTER (WHERE status = 'win')::int AS wins,
              count(*) FILTER (WHERE status = 'loss')::int AS losses
         FROM signals WHERE status <> 'cancelled' AND issued_at > now() - interval '30 days'`,
    );
    const ch = await query(`SELECT count(*) FILTER (WHERE joined)::int AS joined, count(*)::int AS linked FROM delivery_links WHERE user_id = $1`, [req.user.id]);
    const end = sub?.current_period_end ? new Date(sub.current_period_end) : null;
    const days = sub?.plan === 'yearly' ? 365 : 90;
    const daysLeft = end ? Math.max(0, Math.ceil((end.getTime() - Date.now()) / 86400000)) : null;
    const r = s.rows[0];
    res.json({
      plan: { name: sub?.plan || null, provider: sub?.provider || null, currentPeriodEnd: end, daysLeft, periodDays: days },
      channels: { joined: ch.rows[0].joined, linked: ch.rows[0].linked },
      last30: { sent: r.sent, open: r.open, wins: r.wins, losses: r.losses, winRate: rate(r.wins, r.losses) },
    });
  }),
);

// Signal history for subscribers: open (live) or closed (with results).
meRouter.get(
  '/signals',
  ...requirePaidDevice,
  ah(async (req, res) => {
    const closed = req.query.status === 'closed';
    const limit = Math.min(Number(req.query.limit) || 25, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const { rows } = await query(
      closed
        ? `SELECT * FROM signals WHERE status IN ('win', 'loss', 'expired') ORDER BY resolved_at DESC NULLS LAST LIMIT $1 OFFSET $2`
        : `SELECT * FROM signals WHERE status = 'open' ORDER BY issued_at DESC LIMIT $1 OFFSET $2`,
      [limit + 1, offset],
    );
    res.json({ signals: rows.slice(0, limit).map((x) => subscriberSignal(x)), hasMore: rows.length > limit });
  }),
);

// Billing history. Available even if the plan has ended, so people can find receipts.
meRouter.get(
  '/payments',
  requireAuth,
  ah(async (req, res) => {
    const { rows } = await query(`SELECT * FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`, [req.user.id]);
    const sub = await getSubscription(req.user.id);
    res.json({ payments: rows.map(publicPayment), card: sub?.provider === 'stripe' ? { status: sub.status, plan: sub.plan, renewsOn: sub.current_period_end } : null });
  }),
);

// Recent account activity (sign-ins, payments, device and channel changes).
meRouter.get(
  '/activity',
  requireAuth,
  ah(async (req, res) => {
    const { rows } = await query(
      `SELECT type, ip, user_agent, created_at FROM auth_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
      [req.user.id],
    );
    res.json({ events: rows.map((e) => ({ type: e.type, at: e.created_at, ip: e.ip, userAgent: e.user_agent })) });
  }),
);

meRouter.post(
  '/password',
  requireAuth,
  ah(async (req, res) => {
    const { rows } = await query(`SELECT password_hash FROM users WHERE id = $1`, [req.user.id]);
    if (!rows[0]?.password_hash) throw new HttpError(400, 'NO_PASSWORD', 'You sign in with Google, Facebook or Apple. Use "Forgot password" on the sign-in page to add one.');
    const ok = await bcrypt.compare(String(req.body?.currentPassword || ''), rows[0].password_hash);
    if (!ok) throw new HttpError(400, 'WRONG_PASSWORD', 'Your current password is not right.');
    const err = validatePassword(req.body?.newPassword);
    if (err) throw new HttpError(400, 'WEAK_PASSWORD', err);
    await query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [req.user.id, await bcrypt.hash(req.body.newPassword, 12)]);
    await revokeOtherSessions(req.user.id, req.sessionId);
    await logEvent(req, 'password_changed', { userId: req.user.id });
    res.json({ ok: true });
  }),
);

meRouter.post(
  '/sign-out-others',
  requireAuth,
  ah(async (req, res) => {
    const { rowCount } = await query(
      `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND id <> $2`,
      [req.user.id, req.sessionId],
    );
    await logEvent(req, 'signed_out_others', { userId: req.user.id });
    res.json({ ok: true, signedOut: rowCount });
  }),
);

// How often past signals reached each target: shown as a percentage next to TP1/TP2/TP3 on signal cards.
// Only closed signals that carried three targets count, and nothing is shown below 10 of them.
meRouter.get(
  '/target-stats',
  ...requirePaidDevice,
  ah(async (req, res) => {
    const { rows } = await query(
      `SELECT pair, count(*)::int AS n,
              count(*) FILTER (WHERE tp_hit >= 1)::int AS t1,
              count(*) FILTER (WHERE tp_hit >= 2)::int AS t2,
              count(*) FILTER (WHERE tp_hit >= 3)::int AS t3
         FROM signals
        WHERE status IN ('win', 'loss', 'breakeven', 'expired') AND take_profit_2 IS NOT NULL
          AND resolved_at > now() - interval '180 days'
        GROUP BY ROLLUP (pair)`,
    );
    const pct = (k, n) => Math.round((k / n) * 100);
    const shape = (r) => (r && r.n >= 10 ? { n: r.n, tp: [pct(r.t1, r.n), pct(r.t2, r.n), pct(r.t3, r.n)] } : null);
    const overall = rows.find((r) => r.pair === null);
    const byPair = {};
    for (const r of rows) if (r.pair !== null && r.n >= 10) byPair[r.pair] = shape(r);
    res.json({ overall: shape(overall), byPair, minSample: 10 });
  }),
);

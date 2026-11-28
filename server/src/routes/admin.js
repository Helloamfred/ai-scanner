// Admin console: overview, subscribers, the Trade Desk's saved state, and publishing desk signals.
// Mounted at /api/admin together with the signal/review routes in public.js (same requireAdmin guard).
import { query, tx as withTransaction } from '../db.js';
import { config } from '../config.js';
import { ah, HttpError } from '../lib/util.js';
import { open as openSecret, seal } from '../lib/secretbox.js';
import { isSubscriptionActive } from '../services/access.js';
import { announce, closeText, followUp, updateText } from '../services/broadcast.js';
import { sweepExpired } from '../services/delivery.js';
import { expireForSignal, fanOut } from '../services/execution.js';
import { issueAndSend, misuseCounts } from '../services/tradecodes.js';
import { logEvent, revokeAllSessions } from '../services/sessions.js';
import { createSignal, publicSignal, resolveSignal, updateOpenSignal } from '../services/signals.js';
import { adminRouter } from './public.js';
import { adminView, clearFeedCache, finnhubNews, loadIntegrations, nytStories, saveIntegration, setStatus, twelveQuotes, xPosts } from '../services/feeds.js';

export { adminRouter };

const rate = (w, l) => (w + l > 0 ? Math.round((w / (w + l)) * 1000) / 10 : null);
const needSession = (req) => {
  if (req.adminVia !== 'session') throw new HttpError(403, 'SESSION_REQUIRED', 'Sign in as an admin to do this.');
};

// ---------------------------------------------------------------------------
// Overview
adminRouter.get(
  '/overview',
  ah(async (req, res) => {
    const subs = await query(
      `SELECT count(*) FILTER (WHERE status IN ('active','trialing') AND (current_period_end IS NULL OR current_period_end > now()))::int AS active,
              count(*) FILTER (WHERE plan = 'yearly' AND status IN ('active','trialing') AND (current_period_end IS NULL OR current_period_end > now()))::int AS yearly,
              count(*) FILTER (WHERE plan = 'quarterly' AND status IN ('active','trialing') AND (current_period_end IS NULL OR current_period_end > now()))::int AS quarterly,
              count(*) FILTER (WHERE status IN ('active','trialing') AND current_period_end BETWEEN now() AND now() + interval '7 days')::int AS ending_soon
         FROM subscriptions`,
    );
    const users = await query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new7,
              count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS new30
         FROM users WHERE role = 'user'`,
    );
    const revenue = await query(
      `SELECT provider, currency, count(*)::int AS payments, COALESCE(sum(amount), 0)::float AS amount
         FROM payments WHERE status = 'paid' AND provider <> 'mock' AND paid_at > now() - interval '30 days'
        GROUP BY provider, currency ORDER BY provider`,
    );
    const signals = await query(
      `SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
              count(*) FILTER (WHERE status = 'win' AND resolved_at > now() - interval '30 days')::int AS wins,
              count(*) FILTER (WHERE status = 'loss' AND resolved_at > now() - interval '30 days')::int AS losses,
              count(*) FILTER (WHERE issued_at > now() - interval '30 days')::int AS sent30,
              COALESCE(sum(result_r) FILTER (WHERE resolved_at > now() - interval '30 days'), 0)::float AS net_r30
         FROM signals`,
    );
    const misc = await query(
      `SELECT (SELECT count(*)::int FROM reviews WHERE status = 'pending') AS pending_reviews,
              (SELECT count(*)::int FROM delivery_links WHERE channel = 'telegram' AND joined) AS telegram,
              (SELECT count(*)::int FROM delivery_links WHERE channel = 'discord' AND joined) AS discord,
              (SELECT count(*)::int FROM trading_accounts WHERE enabled) AS auto_trading,
              (SELECT count(*)::int FROM trade_requests WHERE status = 'executed' AND executed_at > now() - interval '30 days') AS executed30`,
    );
    const lease = await readLease();
    const s = signals.rows[0];
    res.json({
      subscribers: subs.rows[0],
      users: users.rows[0],
      revenue30: revenue.rows,
      signals: { open: s.open, sent30: s.sent30, wins30: s.wins, losses30: s.losses, winRate30: rate(s.wins, s.losses), netR30: Math.round(s.net_r30 * 100) / 100 },
      reviewsPending: misc.rows[0].pending_reviews,
      channels: { telegram: misc.rows[0].telegram, discord: misc.rows[0].discord },
      trading: { accountsOn: misc.rows[0].auto_trading, executed30: misc.rows[0].executed30 },
      scanner: lease && lease.until > Date.now() ? { running: true, label: lease.label, email: lease.email, since: lease.since } : { running: false },
    });
  }),
);

// ---------------------------------------------------------------------------
// Subscribers
const USER_FILTERS = {
  all: 'TRUE',
  active: `s.status IN ('active','trialing') AND (s.current_period_end IS NULL OR s.current_period_end > now())`,
  expired: `s.user_id IS NOT NULL AND NOT (s.status IN ('active','trialing') AND (s.current_period_end IS NULL OR s.current_period_end > now()))`,
  unpaid: `s.user_id IS NULL OR s.status = 'none'`,
  admins: `u.role = 'admin'`,
};

function userRow(r) {
  const sub = r.sub_status ? { status: r.sub_status, plan: r.plan, provider: r.provider, current_period_end: r.current_period_end } : null;
  return {
    id: r.id,
    email: r.email,
    role: r.role,
    verified: Boolean(r.email_verified_at),
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    subscription: {
      active: isSubscriptionActive(sub),
      status: r.sub_status || 'none',
      plan: r.plan || null,
      provider: r.provider || null,
      currentPeriodEnd: r.current_period_end || null,
    },
    device: r.device_label || null,
    channels: { telegram: Boolean(r.tg), discord: Boolean(r.dc) },
    tradingAccounts: r.accounts || 0,
  };
}

const USER_SELECT = `
  SELECT u.id, u.email, u.role, u.email_verified_at, u.created_at,
         s.status AS sub_status, s.plan, s.provider, s.current_period_end,
         (SELECT label FROM devices d WHERE d.user_id = u.id AND d.revoked_at IS NULL LIMIT 1) AS device_label,
         (SELECT max(last_seen_at) FROM sessions x WHERE x.user_id = u.id) AS last_seen_at,
         EXISTS (SELECT 1 FROM delivery_links l WHERE l.user_id = u.id AND l.channel = 'telegram' AND l.joined) AS tg,
         EXISTS (SELECT 1 FROM delivery_links l WHERE l.user_id = u.id AND l.channel = 'discord' AND l.joined) AS dc,
         (SELECT count(*)::int FROM trading_accounts a WHERE a.user_id = u.id) AS accounts
    FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id`;

adminRouter.get(
  '/users',
  ah(async (req, res) => {
    const filter = USER_FILTERS[req.query.filter] ? req.query.filter : 'all';
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const params = [];
    let where = USER_FILTERS[filter];
    if (q) {
      params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
      where += ` AND lower(u.email) LIKE $${params.length}`;
    }
    params.push(offset);
    const { rows } = await query(`${USER_SELECT} WHERE ${where} ORDER BY u.created_at DESC LIMIT 51 OFFSET $${params.length}`, params);
    const misuse = await misuseCounts();
    res.json({ users: rows.slice(0, 50).map((r) => ({ ...userRow(r), codeSharing: misuse[r.id] || null })), hasMore: rows.length > 50 });
  }),
);

async function loadUser(id) {
  const { rows } = await query(`${USER_SELECT} WHERE u.id::text = $1`, [String(id)]);
  if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'User not found.');
  return rows[0];
}

adminRouter.get(
  '/users/:id',
  ah(async (req, res) => {
    const u = await loadUser(req.params.id);
    const payments = await query(
      `SELECT id, provider, plan, amount, currency, status, receipt, created_at, paid_at FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [u.id],
    );
    const events = await query(`SELECT type, ip, created_at FROM auth_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`, [u.id]);
    const accounts = await query(
      `SELECT label, kind, platform, status, enabled, mode FROM trading_accounts WHERE user_id = $1 ORDER BY created_at`,
      [u.id],
    );
    // Someone else pasted this subscriber's trade codes: a sign they're sharing signals.
    const shared = await query(
      `SELECT m.reason, m.created_at, m.ip, t.email AS tried_by, s.pair FROM trade_code_misuse m
         LEFT JOIN users t ON t.id = m.tried_by LEFT JOIN trade_codes c ON c.id = m.code_id LEFT JOIN signals s ON s.id = c.signal_id
        WHERE m.owner_id = $1 ORDER BY m.created_at DESC LIMIT 20`,
      [u.id],
    );
    res.json({
      user: userRow(u),
      codeSharing: shared.rows.map((m) => ({ triedBy: m.tried_by, pair: m.pair, ip: m.ip, at: m.created_at })),
      payments: payments.rows.map((p) => ({ ...p, amount: Number(p.amount) })),
      events: events.rows.map((e) => ({ type: e.type, ip: e.ip, at: e.created_at })),
      tradingAccounts: accounts.rows,
    });
  }),
);

async function audit(req, type, userId) {
  await logEvent(req, type, { userId }).catch(() => {});
  if (req.user) await logEvent(req, `${type}_by_admin`, { userId: req.user.id, email: req.user.email }).catch(() => {});
}

// Give or extend access without a payment (refunds, partners, testers).
adminRouter.post(
  '/users/:id/extend',
  ah(async (req, res) => {
    const days = Math.round(Number(req.body?.days));
    if (!Number.isFinite(days) || days < 1 || days > 3650) throw new HttpError(400, 'INVALID_DAYS', 'days must be between 1 and 3650.');
    const plan = ['quarterly', 'yearly'].includes(req.body?.plan) ? req.body.plan : days >= 365 ? 'yearly' : 'quarterly';
    const u = await loadUser(req.params.id);
    await withTransaction(async (db) => {
      const { rows } = await db.query(`SELECT * FROM subscriptions WHERE user_id = $1 FOR UPDATE`, [u.id]);
      const sub = rows[0];
      if (sub?.provider === 'stripe' && isSubscriptionActive(sub)) {
        throw new HttpError(409, 'CARD_SUBSCRIPTION', 'This user pays by card. Change their plan in Stripe instead.');
      }
      const from = isSubscriptionActive(sub) && sub.current_period_end ? new Date(sub.current_period_end) : new Date();
      const end = new Date(from.getTime() + days * 86400000);
      await db.query(
        `INSERT INTO subscriptions (user_id, plan, provider, status, current_period_end, updated_at)
         VALUES ($1, $2, 'admin', 'active', $3, now())
         ON CONFLICT (user_id) DO UPDATE SET plan = $2, provider = 'admin', status = 'active', current_period_end = $3, updated_at = now()`,
        [u.id, plan, end],
      );
    });
    await audit(req, 'plan_extended', u.id);
    res.json({ user: userRow(await loadUser(u.id)) });
  }),
);

adminRouter.post(
  '/users/:id/cancel',
  ah(async (req, res) => {
    const u = await loadUser(req.params.id);
    if (u.provider === 'stripe' && isSubscriptionActive({ status: u.sub_status, current_period_end: u.current_period_end })) {
      throw new HttpError(409, 'CARD_SUBSCRIPTION', 'This user pays by card. Cancel it in Stripe so they are not charged again.');
    }
    await query(`UPDATE subscriptions SET status = 'canceled', current_period_end = now(), updated_at = now() WHERE user_id = $1`, [u.id]);
    await audit(req, 'plan_cancelled', u.id);
    sweepExpired().catch((err) => console.error('[admin] sweep:', err.message)); // remove from channels now
    res.json({ user: userRow(await loadUser(u.id)) });
  }),
);

adminRouter.post(
  '/users/:id/reset-device',
  ah(async (req, res) => {
    const u = await loadUser(req.params.id);
    await query(`UPDATE devices SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [u.id]);
    await audit(req, 'device_reset', u.id);
    res.json({ user: userRow(await loadUser(u.id)) });
  }),
);

adminRouter.post(
  '/users/:id/sign-out',
  ah(async (req, res) => {
    const u = await loadUser(req.params.id);
    if (req.user && u.id === req.user.id) throw new HttpError(400, 'SELF', 'Use Sign out to end your own session.');
    await revokeAllSessions(u.id);
    await audit(req, 'signed_out_by_admin', u.id);
    res.json({ ok: true });
  }),
);

adminRouter.post(
  '/users/:id/role',
  ah(async (req, res) => {
    needSession(req);
    const role = req.body?.role;
    if (!['user', 'admin'].includes(role)) throw new HttpError(400, 'INVALID_ROLE', 'role must be user or admin.');
    const u = await loadUser(req.params.id);
    if (u.id === req.user.id && role !== 'admin') throw new HttpError(400, 'SELF', "You can't remove your own admin access.");
    if (role === 'user' && config.adminEmails.includes(u.email.toLowerCase())) {
      throw new HttpError(409, 'IN_ADMIN_EMAILS', 'This email is in ADMIN_EMAILS on the server. Remove it there first.');
    }
    if (role === 'admin' && !u.email_verified_at) throw new HttpError(409, 'NOT_VERIFIED', 'The user must verify their email first.');
    await query(`UPDATE users SET role = $2 WHERE id = $1`, [u.id, role]);
    await audit(req, role === 'admin' ? 'made_admin' : 'admin_removed', u.id);
    res.json({ user: userRow(await loadUser(u.id)) });
  }),
);

// ---------------------------------------------------------------------------
// Desk state: what the Trade Desk saves, shared by every admin device.
const GLOBAL_KEYS = new Set(['dtd_strategy_v3', 'dtd_sigcfg', 'dtd_markets', 'dtd_watch', 'dtd_signals', 'dtd_apply_hist', 'dtd_publish']);
const PERSONAL_KEYS = new Set(['dtd_cfg', 'dtd_fastcfg', 'dtd_dt_trades', 'dtd_m5', 'dtd_m5_sent', 'dtd_m5_seq', 'dtd_tg_lines', 'dtd_tg_prev']);

adminRouter.get(
  '/desk/state',
  ah(async (req, res) => {
    needSession(req);
    const { rows } = await query(`SELECT scope, key, value, sealed, updated_at FROM desk_state WHERE scope = 'global' OR scope = $1`, [req.user.id]);
    const global = {};
    const mine = {};
    for (const r of rows) {
      if (r.key.startsWith('__')) continue;
      if (r.scope === 'global') global[r.key] = r.value;
      else {
        try {
          mine[r.key] = r.sealed ? JSON.parse(openSecret(r.sealed)) : r.value;
        } catch {
          /* key rotated: drop the value, the desk falls back to defaults */
        }
      }
    }
    res.json({ global, mine, at: Date.now() });
  }),
);

adminRouter.put(
  '/desk/state',
  ah(async (req, res) => {
    needSession(req);
    const values = req.body?.values;
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new HttpError(400, 'INVALID', 'Send { values: { key: value } }.');
    const entries = Object.entries(values);
    if (!entries.length || entries.length > 20) throw new HttpError(400, 'INVALID', 'Send 1 to 20 values.');
    for (const [key, value] of entries) {
      if (GLOBAL_KEYS.has(key)) {
        await query(
          `INSERT INTO desk_state (scope, key, value, updated_by, updated_at) VALUES ('global', $1, $2, $3, now())
           ON CONFLICT (scope, key) DO UPDATE SET value = $2, updated_by = $3, updated_at = now()`,
          [key, JSON.stringify(value ?? null), req.user.id],
        );
      } else if (PERSONAL_KEYS.has(key)) {
        // Personal settings hold API tokens (Deriv, Claude, the MT5 bridge bot), so they're encrypted at rest.
        await query(
          `INSERT INTO desk_state (scope, key, sealed, updated_by, updated_at) VALUES ($1, $2, $3, $1, now())
           ON CONFLICT (scope, key) DO UPDATE SET sealed = $3, value = NULL, updated_at = now()`,
          [req.user.id, key, seal(JSON.stringify(value ?? null))],
        );
      } else throw new HttpError(400, 'UNKNOWN_KEY', `Unknown desk key: ${key}`);
    }
    res.json({ ok: true });
  }),
);

// Only one device runs the automatic scan at a time, so two admin phones don't double-signal.
const LEASE_MS = 90_000;
async function readLease() {
  const { rows } = await query(`SELECT value FROM desk_state WHERE scope = 'global' AND key = '__lease'`);
  return rows[0]?.value || null;
}

adminRouter.post(
  '/desk/lease',
  ah(async (req, res) => {
    needSession(req);
    const deviceId = String(req.body?.deviceId || '').slice(0, 64);
    if (!deviceId) throw new HttpError(400, 'INVALID', 'deviceId is required.');
    const label = String(req.body?.label || 'A device').slice(0, 60);
    const release = req.body?.release === true;
    const lease = await withTransaction(async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtext('desk_lease'))`);
      const { rows } = await db.query(`SELECT value FROM desk_state WHERE scope = 'global' AND key = '__lease'`);
      const cur = rows[0]?.value || null;
      const free = !cur || cur.until < Date.now() || cur.deviceId === deviceId;
      let next = cur;
      if (release) next = cur?.deviceId === deviceId ? null : cur;
      else if (free || req.body?.take === true) {
        next = { deviceId, label, email: req.user.email, until: Date.now() + LEASE_MS, since: cur?.deviceId === deviceId ? cur.since : Date.now() };
      }
      if (next !== cur) {
        await db.query(
          `INSERT INTO desk_state (scope, key, value, updated_by, updated_at) VALUES ('global', '__lease', $1, $2, now())
           ON CONFLICT (scope, key) DO UPDATE SET value = $1, updated_by = $2, updated_at = now()`,
          [JSON.stringify(next), req.user.id],
        );
      }
      return next;
    });
    const active = lease && lease.until > Date.now();
    res.json({
      mine: Boolean(active && lease.deviceId === deviceId),
      holder: active ? { label: lease.label, email: lease.email, since: lease.since } : null,
    });
  }),
);

// ---------------------------------------------------------------------------
// Desk signals → subscribers. :id is "desk:<desk id>" or our own id.
adminRouter.post(
  '/desk/signals',
  ah(async (req, res) => {
    needSession(req);
    const b = req.body || {};
    if (!b.deskId) throw new HttpError(400, 'INVALID_SIGNAL', 'deskId is required.');
    const tps = Array.isArray(b.targets) ? b.targets : [];
    const { signal, created } = await createSignal({
      externalId: `desk:${String(b.deskId).slice(0, 120)}`,
      symbol: b.symbol,
      pair: b.pair,
      direction: b.direction,
      confidence: b.score,
      timeframe: b.timeframe,
      entryPrice: b.entry,
      stopLoss: b.stopLoss,
      takeProfit: tps[0],
      takeProfit2: tps[1],
      takeProfit3: tps[2],
      setup: b.setup,
      issuedAt: b.issuedAt,
      source: 'desk',
      publishedBy: req.user.id,
    });
    let tradeRequests = 0;
    if (created) {
      await announce(signal);
      tradeRequests = await fanOut(signal).catch((err) => (console.error('[fanOut]', err.message), 0));
      if (signal.premium) setImmediate(() => issueAndSend(signal).catch((err) => console.error('[codes]', err.message)));
    }
    res.status(created ? 201 : 200).json({ signal: publicSignal(signal), created, tradeRequests });
  }),
);

adminRouter.post(
  '/desk/signals/:id/update',
  ah(async (req, res) => {
    needSession(req);
    const { before, signal } = await updateOpenSignal(req.params.id, req.body || {});
    await followUp(signal, updateText(before, signal));
    res.json({ signal: publicSignal(signal) });
  }),
);

adminRouter.post(
  '/desk/signals/:id/close',
  ah(async (req, res) => {
    needSession(req);
    const b = req.body || {};
    const r = Number(b.resultR);
    const status = b.status || (!Number.isFinite(r) ? 'expired' : r > 0.05 ? 'win' : r < -0.05 ? 'loss' : 'breakeven');
    const signal = await resolveSignal(req.params.id, { ...b, status });
    await expireForSignal(signal.id);
    await followUp(signal, closeText(signal));
    res.json({ signal: publicSignal(signal) });
  }),
);

// Published signals with how the desk is tracking them (admin view).
adminRouter.get(
  '/desk/published',
  ah(async (req, res) => {
    const { rows } = await query(
      `SELECT * FROM signals WHERE source = 'desk' AND (status = 'open' OR resolved_at > now() - interval '7 days') ORDER BY issued_at DESC LIMIT 100`,
    );
    res.json({ signals: rows.map((s) => publicSignal(s)) });
  }),
);

// ---------------------------------------------------------------------------
// Markets & news sources for the dashboards. Keys are write-only: the page only sees the last 4 characters.
adminRouter.get(
  '/integrations',
  ah(async (req, res) => res.json({ integrations: adminView(await loadIntegrations()) })),
);

adminRouter.put(
  '/integrations/:key',
  ah(async (req, res) => {
    needSession(req);
    await saveIntegration(req.params.key, req.body || {}, req.user.id);
    await logEvent(req, `integration_${req.params.key}_saved`, { userId: req.user.id, email: req.user.email });
    res.json({ integrations: adminView(await loadIntegrations()) });
  }),
);

// Try the saved key once and report what came back, so admins know it works before subscribers look.
adminRouter.post(
  '/integrations/:key/test',
  ah(async (req, res) => {
    needSession(req);
    const i = await loadIntegrations();
    const it = i[req.params.key];
    if (!it) throw new HttpError(404, 'NOT_FOUND', 'Unknown integration.');
    if (!it.secret) throw new HttpError(400, 'NO_KEY', 'Save an API key first.');
    let result;
    try {
      if (req.params.key === 'nyt') result = `${(await nytStories(it.secret, it.config.sections.slice(0, 1))).length} stories`;
      else if (req.params.key === 'finnhub') result = `${(await finnhubNews(it.secret, ['general'])).length} articles`;
      else if (req.params.key === 'x') result = `${(await xPosts(it.secret, it.config.query, 10)).length} posts`;
      else if (req.params.key === 'twelvedata') result = `${(await twelveQuotes(it.secret, ['EUR/USD'])).length ? 'EUR/USD quote received' : 'no quote returned'}`;
      else result = 'nothing to test';
      await setStatus(req.params.key, `Working: ${result}`);
      clearFeedCache();
      res.json({ ok: true, message: `Working: ${result}.` });
    } catch (err) {
      await setStatus(req.params.key, `Error: ${err.message}`);
      res.status(400).json({ error: 'TEST_FAILED', message: `The provider said: ${err.message}` });
    }
  }),
);

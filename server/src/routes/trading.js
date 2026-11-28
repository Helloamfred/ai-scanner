import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { query } from '../db.js';
import { open, seal } from '../lib/secretbox.js';
import { ah, HttpError } from '../lib/util.js';
import { requirePaidDevice } from '../middleware/guards.js';
import { deriv, metaapi, oanda } from '../services/brokers.js';
import { discord } from '../services/discord.js';
import { decide, handleDiscordComponent } from '../services/execution.js';
import { logEvent } from '../services/sessions.js';
import { myCodes, redeem } from '../services/tradecodes.js';

// Guessing codes is pointless (60 random bits, tied to one account), but keep pastes to a human pace.
const codeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `code:${req.user?.id || req.ip}`,
  message: { error: 'TOO_MANY_ATTEMPTS', message: 'Too many code attempts. Wait 15 minutes and try again.' },
});

export const tradingRouter = Router();
tradingRouter.use(...requirePaidDevice);

// EUR/USD style pairs, or a Deriv index name such as "Volatility 75 Index".
const PAIR_RE = /^(?:[A-Z0-9]{2,10}\/[A-Z0-9]{2,10}|[A-Za-z0-9][A-Za-z0-9 .()+-]{1,32} Index)$/;

function publicAccount(a) {
  return {
    id: a.id,
    kind: a.kind,
    platform: a.platform,
    label: a.label,
    server: a.server,
    login: a.login,
    brokerAccountId: a.kind === 'oanda' || a.kind === 'deriv' ? a.broker_account_id : null,
    brokerName: a.broker_name || null,
    currency: a.currency || null,
    tpLevel: a.tp_level,
    stake: Number(a.stake),
    multiplier: a.multiplier,
    environment: a.environment,
    status: a.status,
    statusDetail: a.status_detail,
    enabled: a.enabled,
    mode: a.mode,
    lotSize: Number(a.lot_size),
    maxLot: Number(a.max_lot),
    maxOpenTrades: a.max_open_trades,
    allowedPairs: a.allowed_pairs,
    symbolSuffix: a.symbol_suffix,
    requireStopLoss: a.require_stop_loss,
    riskAccepted: Boolean(a.risk_accepted_at),
    createdAt: a.created_at,
  };
}

async function ownAccount(userId, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new HttpError(404, 'NOT_FOUND', 'Trading account not found.');
  const { rows } = await query(`SELECT * FROM trading_accounts WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Trading account not found.');
  return rows[0];
}

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

tradingRouter.get(
  '/accounts',
  ah(async (req, res) => {
    const { rows } = await query(`SELECT * FROM trading_accounts WHERE user_id = $1 ORDER BY created_at`, [req.user.id]);
    res.json({ accounts: rows.map(publicAccount), brokers: config.brokers, approvalMinutes: config.execution.approvalMinutes });
  }),
);

// Link a new account. MT4/MT5 returns a secure MetaApi link where the user types their login and password.
tradingRouter.post(
  '/accounts',
  ah(async (req, res) => {
    const kind = req.body?.kind;
    const { rows: count } = await query(`SELECT count(*)::int AS n FROM trading_accounts WHERE user_id = $1`, [req.user.id]);
    if (count[0].n >= config.execution.maxAccountsPerUser) {
      throw new HttpError(400, 'TOO_MANY_ACCOUNTS', `You can link up to ${config.execution.maxAccountsPerUser} trading accounts.`);
    }

    const brokerName = clean(req.body.brokerName, 40) || null;

    if (kind === 'mt4' || kind === 'mt5') {
      if (!config.brokers.metaapi) throw new HttpError(503, 'BROKER_UNAVAILABLE', 'MetaTrader linking is not available yet.');
      const server = clean(req.body.server, 100);
      if (server.length < 3) throw new HttpError(400, 'INVALID_SERVER', 'Enter your broker server name exactly as it appears in MetaTrader, e.g. ICMarketsSC-Live.');
      // The account ID is the MT login number. Optional: if given, MetaApi's page only asks for the password.
      const login = clean(req.body.login, 20);
      if (login && !/^\d{4,15}$/.test(login)) throw new HttpError(400, 'INVALID_LOGIN', 'Your MT account number is the digits you log in with, e.g. 81234567.');
      const label = clean(req.body.label, 40) || `${brokerName || kind.toUpperCase()} ${login || server}`;
      const draft = await metaapi.createDraft({ name: `${label} (${req.user.email})`.slice(0, 64), server, platform: kind, login: login || undefined });
      const link = await metaapi.configurationLink(draft.id);
      const { rows } = await query(
        `INSERT INTO trading_accounts (user_id, kind, platform, label, server, broker_account_id, region, status, login, broker_name)
         VALUES ($1, 'metaapi', $2, $3, $4, $5, $6, 'pending_setup', $7, $8) RETURNING *`,
        [req.user.id, kind, label, server, draft.id, config.execution.metaapiRegion, login || null, brokerName],
      );
      await logEvent(req, 'trading_account_added', { userId: req.user.id });
      return res.status(201).json({ account: publicAccount(rows[0]), configurationLink: link });
    }

    if (kind === 'oanda') {
      if (!config.brokers.oanda) throw new HttpError(503, 'BROKER_UNAVAILABLE', 'OANDA linking is not available yet.');
      const accountId = clean(req.body.accountId, 40);
      const token = clean(req.body.token, 200);
      const environment = req.body.environment === 'live' ? 'live' : 'practice';
      if (!/^[0-9-]{6,40}$/.test(accountId) || token.length < 20) throw new HttpError(400, 'INVALID_DETAILS', 'Enter your OANDA account ID (like 101-004-1234567-001) and API token.');
      await oanda.verify({ accountId, token, environment });
      const { rows } = await query(
        `INSERT INTO trading_accounts (user_id, kind, label, broker_account_id, environment, credentials_enc, login, status)
         VALUES ($1, 'oanda', $2, $3, $4, $5, $3, 'connected') RETURNING *`,
        [req.user.id, clean(req.body.label, 40) || `OANDA ${environment === 'live' ? 'Live' : 'Practice'}`, accountId, environment, seal(token)],
      );
      await logEvent(req, 'trading_account_added', { userId: req.user.id });
      return res.status(201).json({ account: publicAccount(rows[0]) });
    }

    if (kind === 'deriv') {
      if (!config.brokers.deriv) throw new HttpError(503, 'BROKER_UNAVAILABLE', 'Deriv linking is not available yet.');
      const accountId = clean(req.body.accountId, 20).toUpperCase();
      const token = clean(req.body.token, 200);
      if (accountId && !/^[A-Z]{2,6}\d{3,12}$/.test(accountId)) throw new HttpError(400, 'INVALID_DETAILS', 'Your Deriv account ID looks like CR1234567 (real) or VRTC1234567 (demo).');
      if (token.length < 8 || /^pat_/.test(token)) throw new HttpError(400, 'INVALID_DETAILS', 'Paste the API token from Deriv: Account settings, then API token, with Read and Trade ticked.');
      const info = await deriv.verify({ accountId, token });
      const { rows: dup } = await query(`SELECT 1 FROM trading_accounts WHERE user_id = $1 AND kind = 'deriv' AND broker_account_id = $2`, [req.user.id, info.loginid]);
      if (dup[0]) throw new HttpError(409, 'ALREADY_LINKED', `${info.loginid} is already linked.`);
      const { rows } = await query(
        `INSERT INTO trading_accounts (user_id, kind, label, broker_account_id, login, environment, credentials_enc, currency, broker_name, status, require_stop_loss)
         VALUES ($1, 'deriv', $2, $3, $3, $4, $5, $6, 'Deriv', 'connected', true) RETURNING *`,
        [req.user.id, clean(req.body.label, 40) || `Deriv ${info.virtual ? 'demo' : 'real'} ${info.loginid}`, info.loginid, info.virtual ? 'demo' : 'live', seal(token), info.currency],
      );
      await logEvent(req, 'trading_account_added', { userId: req.user.id });
      return res.status(201).json({ account: publicAccount(rows[0]) });
    }

    if (kind === 'paper') {
      if (!config.brokers.paper) throw new HttpError(503, 'BROKER_UNAVAILABLE', 'Paper trading is not available.');
      const { rows } = await query(
        `INSERT INTO trading_accounts (user_id, kind, label, status, login) VALUES ($1, 'paper', $2, 'connected', 'Simulated') RETURNING *`,
        [req.user.id, clean(req.body.label, 40) || 'Paper account'],
      );
      return res.status(201).json({ account: publicAccount(rows[0]) });
    }

    throw new HttpError(400, 'INVALID_KIND', 'Choose Deriv, MT4, MT5, OANDA or paper.');
  }),
);

// New secure link (e.g. the first one expired, or to change the MT password).
tradingRouter.post(
  '/accounts/:id/login-link',
  ah(async (req, res) => {
    const a = await ownAccount(req.user.id, req.params.id);
    if (a.kind !== 'metaapi') throw new HttpError(400, 'NOT_METATRADER', 'Only MetaTrader accounts use a login link.');
    res.json({ configurationLink: await metaapi.configurationLink(a.broker_account_id) });
  }),
);

// Ask MetaApi whether the account has finished connecting.
tradingRouter.post(
  '/accounts/:id/refresh',
  ah(async (req, res) => {
    const a = await ownAccount(req.user.id, req.params.id);
    if (a.kind === 'metaapi') {
      const s = await metaapi.status(a.broker_account_id);
      const { rows } = await query(
        `UPDATE trading_accounts SET status = $2, status_detail = $3, login = COALESCE($4, login), region = COALESCE($5, region),
                enabled = CASE WHEN $2 = 'connected' THEN enabled ELSE false END, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [a.id, s.status, s.detail, s.login, s.region],
      );
      return res.json({ account: publicAccount(rows[0]) });
    }
    if (a.kind === 'deriv') {
      // Re-check the token (it may have been deleted on Deriv) and refresh the currency.
      let status = 'connected';
      let detail = null;
      let currency = a.currency;
      try {
        currency = (await deriv.verify({ accountId: a.broker_account_id, token: open(a.credentials_enc) })).currency;
      } catch (err) {
        status = 'error';
        detail = err.message;
      }
      const { rows } = await query(
        `UPDATE trading_accounts SET status = $2, status_detail = $3, currency = $4,
                enabled = CASE WHEN $2 = 'connected' THEN enabled ELSE false END, updated_at = now() WHERE id = $1 RETURNING *`,
        [a.id, status, detail, currency],
      );
      return res.json({ account: publicAccount(rows[0]) });
    }
    res.json({ account: publicAccount(a) });
  }),
);

// Execution rules.
tradingRouter.patch(
  '/accounts/:id',
  ah(async (req, res) => {
    const a = await ownAccount(req.user.id, req.params.id);
    const b = req.body || {};
    const set = {};
    if (b.label !== undefined) set.label = clean(b.label, 40) || a.label;
    if (b.mode !== undefined) {
      if (!['manual', 'auto'].includes(b.mode)) throw new HttpError(400, 'INVALID_RULES', 'Mode must be manual or auto.');
      set.mode = b.mode;
    }
    const lot = (v, name) => {
      const x = Number(v);
      if (!Number.isFinite(x) || x < 0.01 || x > 100) throw new HttpError(400, 'INVALID_RULES', `${name} must be between 0.01 and 100 lots.`);
      return Math.round(x * 100) / 100;
    };
    if (b.lotSize !== undefined) set.lot_size = lot(b.lotSize, 'Lot size');
    if (b.maxLot !== undefined) set.max_lot = lot(b.maxLot, 'Maximum lot size');
    if (b.maxOpenTrades !== undefined) {
      const x = Number(b.maxOpenTrades);
      if (!Number.isInteger(x) || x < 1 || x > 50) throw new HttpError(400, 'INVALID_RULES', 'Max open trades must be 1 to 50.');
      set.max_open_trades = x;
    }
    if (b.allowedPairs !== undefined) {
      if (!Array.isArray(b.allowedPairs) || b.allowedPairs.length > 50 || !b.allowedPairs.every((p) => PAIR_RE.test(p))) {
        throw new HttpError(400, 'INVALID_RULES', 'Pairs must look like EUR/USD.');
      }
      set.allowed_pairs = b.allowedPairs;
    }
    if (b.symbolSuffix !== undefined) {
      if (!/^[A-Za-z0-9._-]{0,10}$/.test(b.symbolSuffix)) throw new HttpError(400, 'INVALID_RULES', 'Symbol ending can use letters, numbers, dot, dash or underscore (max 10).');
      set.symbol_suffix = b.symbolSuffix;
    }
    if (b.requireStopLoss !== undefined) set.require_stop_loss = Boolean(b.requireStopLoss);
    if (b.tpLevel !== undefined) {
      const x = Number(b.tpLevel);
      if (![1, 2, 3].includes(x)) throw new HttpError(400, 'INVALID_RULES', 'Take profit must be TP1, TP2 or TP3.');
      set.tp_level = x;
    }
    if (b.stake !== undefined) {
      const x = Number(b.stake);
      if (!Number.isFinite(x) || x < 1 || x > 2000) throw new HttpError(400, 'INVALID_RULES', 'Stake must be between 1 and 2,000.');
      set.stake = Math.round(x * 100) / 100;
    }
    if (b.multiplier !== undefined) {
      const x = Number(b.multiplier);
      if (!Number.isInteger(x) || x < 1 || x > 5000) throw new HttpError(400, 'INVALID_RULES', 'Multiplier must be a whole number from 1 to 5,000.');
      set.multiplier = x;
    }
    if (b.acceptRisk === true && !a.risk_accepted_at) set.risk_accepted_at = new Date();
    if (b.enabled !== undefined) {
      if (b.enabled && a.status !== 'connected') throw new HttpError(400, 'NOT_CONNECTED', 'Finish connecting this account before turning on auto-execution.');
      if (b.enabled && !a.risk_accepted_at && !set.risk_accepted_at) throw new HttpError(400, 'RISK_NOT_ACCEPTED', 'Please confirm you understand the risks first.');
      set.enabled = Boolean(b.enabled);
    }
    const lotAfter = set.lot_size ?? Number(a.lot_size);
    const maxAfter = set.max_lot ?? Number(a.max_lot);
    if (lotAfter > maxAfter) throw new HttpError(400, 'INVALID_RULES', 'Lot size cannot be bigger than the maximum lot size.');

    const cols = Object.keys(set);
    if (!cols.length) return res.json({ account: publicAccount(a) });
    const { rows } = await query(
      `UPDATE trading_accounts SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`,
      [a.id, ...Object.values(set)],
    );
    if (set.enabled !== undefined) await logEvent(req, set.enabled ? 'autotrade_on' : 'autotrade_off', { userId: req.user.id });
    res.json({ account: publicAccount(rows[0]) });
  }),
);

tradingRouter.delete(
  '/accounts/:id',
  ah(async (req, res) => {
    const a = await ownAccount(req.user.id, req.params.id);
    if (a.kind === 'metaapi') await metaapi.remove(a.broker_account_id);
    await query(`DELETE FROM trading_accounts WHERE id = $1`, [a.id]);
    await logEvent(req, 'trading_account_removed', { userId: req.user.id });
    res.json({ ok: true });
  }),
);

// Trade requests: pending approvals and history.
tradingRouter.get(
  '/requests',
  ah(async (req, res) => {
    const pending = req.query.status === 'pending';
    const { rows } = await query(
      `SELECT r.*, s.pair, s.direction, s.entry_price, s.stop_loss, s.take_profit AS signal_tp, s.timeframe, s.status AS signal_status, s.result_pips, s.premium,
              a.label AS account_label, a.kind AS account_kind, a.platform, a.broker_name, a.currency, a.multiplier
         FROM trade_requests r
         JOIN signals s ON s.id = r.signal_id
         JOIN trading_accounts a ON a.id = r.account_id
        WHERE r.user_id = $1 AND ${pending ? `r.status = 'pending' AND r.expires_at > now()` : `r.status <> 'pending'`}
        ORDER BY r.created_at DESC LIMIT 50`,
      [req.user.id],
    );
    const n = (v) => (v === null ? null : Number(v));
    // Code-locked trades keep their levels private until the signal closes (your broker shows them).
    const hide = (r) => r.premium && r.signal_status === 'open';
    res.json({
      requests: rows.map((r) => ({
        id: r.id,
        signalId: r.signal_id,
        status: r.status,
        pair: r.pair,
        direction: r.direction,
        symbol: r.symbol,
        volume: Number(r.volume),
        locked: hide(r),
        entryPrice: hide(r) ? null : n(r.entry_price),
        stopLoss: hide(r) ? null : n(r.stop_loss),
        takeProfit: hide(r) ? null : n(r.take_profit) ?? n(r.signal_tp),
        stake: n(r.stake),
        timeframe: r.timeframe,
        account: { label: r.account_label, kind: r.account_kind, platform: r.platform, brokerName: r.broker_name, currency: r.currency, multiplier: r.multiplier },
        decidedVia: r.decided_via,
        brokerOrderId: r.broker_order_id,
        fillPrice: n(r.fill_price),
        error: r.error,
        signalStatus: r.signal_status,
        resultPips: n(r.result_pips),
        expiresAt: r.expires_at,
        createdAt: r.created_at,
        executedAt: r.executed_at,
      })),
    });
  }),
);

// Personal trade codes for code-locked (high-reward) signals.
tradingRouter.get(
  '/codes',
  ah(async (req, res) => res.json({ codes: await myCodes(req.user.id, req.device.id), minRR: config.premiumMinRR })),
);
tradingRouter.post(
  '/codes/redeem',
  codeLimiter,
  ah(async (req, res) => {
    const { request, account, signal } = await redeem({ req, code: req.body?.code, accountId: req.body?.accountId || null });
    res.json({
      status: request.status,
      error: request.error || null,
      pair: signal.pair,
      account: { label: account.label, kind: account.kind },
      brokerOrderId: request.broker_order_id || null,
    });
  }),
);

tradingRouter.post(
  '/requests/:id/:action(approve|skip)',
  ah(async (req, res) => {
    const done = await decide(req.params.id, req.user.id, req.params.action === 'approve' ? 'approve' : 'skip', 'site');
    res.json({ status: done.status, error: done.error, brokerOrderId: done.broker_order_id });
  }),
);

// Discord button clicks arrive here (signed by Discord). Mounted before express.json() in app.js.
export const discordInteractions = [
  express.raw({ type: 'application/json' }),
  ah(async (req, res) => {
    const ok = discord.verifyInteraction(req.body, req.get('x-signature-ed25519'), req.get('x-signature-timestamp'));
    if (!ok) return res.status(401).send('invalid request signature');
    const interaction = JSON.parse(req.body.toString('utf8'));
    if (interaction.type === 1) return res.json({ type: 1 }); // PING
    if (interaction.type === 3) return res.json(await handleDiscordComponent(interaction)); // button
    res.json({ type: 4, data: { content: 'Nothing to do here.', flags: 64 } });
  }),
];

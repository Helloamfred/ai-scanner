// Automatic execution: turns each new signal into a trade request per linked trading account,
// asks the subscriber to approve (site / Telegram / Discord) unless they chose "automatic",
// then places the order at their broker.
import { config } from '../config.js';
import { query } from '../db.js';
import { HttpError } from '../lib/util.js';
import { adapters, brokerSymbol } from './brokers.js';
import { getLinks } from './delivery.js';
import { discord } from './discord.js';
import { telegram } from './telegram.js';

const n = (v) => (v === null || v === undefined ? null : Number(v));
const dir = (d) => (d === 'buy' ? 'BUY' : 'SELL');

/** "0.10 lots" for MetaTrader/OANDA, "5.00 USD stake × 100" for Deriv Multipliers. */
export const sizeText = (req, account) =>
  account.kind === 'deriv' ? `${Number(req.stake ?? req.volume).toFixed(2)} ${account.currency || 'USD'} stake × ${account.multiplier}` : `${n(req.volume)} lots`;

function describe(signal, req, account) {
  const lines = [
    `New signal: ${dir(signal.direction)} ${signal.pair}${signal.timeframe ? ` (${signal.timeframe})` : ''}`,
    `Entry ${n(signal.entry_price) ?? 'market'}, stop ${n(signal.stop_loss) ?? 'none'}, target ${n(req.take_profit ?? signal.take_profit) ?? 'none'}`,
    `Order: ${dir(signal.direction)} ${sizeText(req, account)} of ${req.symbol} on ${account.label}`,
    `Approve within ${config.execution.approvalMinutes} minutes or it is skipped.`,
  ];
  return lines.join('\n');
}

function outcomeText(req, account) {
  const what = `${account ? sizeText(req, account) : `${n(req.volume)} lots`} ${req.symbol} on ${account?.label || 'your account'}`;
  switch (req.status) {
    case 'executed':
      return `Executed: ${what}${req.broker_order_id ? ` (order ${req.broker_order_id})` : ''}.`;
    case 'failed':
      return `Not executed: ${req.error || 'the broker rejected the order'}.`;
    case 'skipped':
      return `Skipped: ${what}.`;
    case 'expired':
      return `Expired: not approved in time, so nothing was placed.`;
    default:
      return null;
  }
}

async function notify(req, signal, account) {
  const links = await getLinks(account.user_id);
  const refs = {};
  const text = describe(signal, req, account);
  const site = `${config.appUrl}/dashboard?tab=trading`;
  if (links.telegram && config.channels.telegram) {
    try {
      const msg = await telegram.sendButtons(links.telegram.external_id, text, [
        [
          { text: 'Approve', callback_data: `ex:a:${req.id}` },
          { text: 'Skip', callback_data: `ex:s:${req.id}` },
        ],
        [{ text: 'Open on the website', url: site }],
      ]);
      refs.tg = { chat: links.telegram.external_id, message: msg.message_id };
    } catch (err) {
      console.error('[execution] telegram notify:', err.message);
    }
  }
  if (links.discord && config.channels.discord) {
    try {
      const msg = await discord.dm(links.discord.external_id, text, [
        {
          type: 1,
          components: [
            { type: 2, style: 3, label: 'Approve', custom_id: `ex:a:${req.id}` },
            { type: 2, style: 2, label: 'Skip', custom_id: `ex:s:${req.id}` },
            { type: 2, style: 5, label: 'Open on the website', url: site },
          ],
        },
      ]);
      refs.dc = { channel: msg.channelId, message: msg.messageId };
    } catch (err) {
      console.error('[execution] discord notify:', err.message);
    }
  }
  if (Object.keys(refs).length) await query(`UPDATE trade_requests SET notify_refs = $2 WHERE id = $1`, [req.id, JSON.stringify(refs)]);
}

/** After a decision, replace the Approve/Skip buttons in Telegram/Discord with the result. */
async function updateNotifications(req) {
  const account = (await query(`SELECT label, kind, currency, multiplier FROM trading_accounts WHERE id = $1`, [req.account_id])).rows[0];
  const text = outcomeText(req, account);
  if (!text) return;
  const refs = req.notify_refs || {};
  if (refs.tg && config.channels.telegram) await telegram.editMessage(refs.tg.chat, refs.tg.message, text).catch(() => {});
  if (refs.dc && config.channels.discord) await discord.editMessage(refs.dc.channel, refs.dc.message, text).catch(() => {});
}

/** One trade request for one account. `manual` (a pasted trade code) skips automatic mode and the approve message. */
export async function createRequest(signal, account, { manual = false } = {}) {
  const expires = new Date(Date.now() + config.execution.approvalMinutes * 60 * 1000);
  const isDeriv = account.kind === 'deriv';
  const volume = isDeriv ? Number(account.stake) : Math.min(Number(account.lot_size), Number(account.max_lot));
  const symbol = brokerSymbol(account, signal);
  // The target this account closes at: TP1, TP2 or TP3 (falls back to the furthest one the signal has).
  const targets = [signal.take_profit, signal.take_profit_2, signal.take_profit_3].map(n);
  const level = Math.min(Number(account.tp_level) || 1, 3);
  const takeProfit = targets.slice(0, level).filter((x) => x !== null).pop() ?? null;

  let rejectReason = null;
  if (!symbol) rejectReason = `${account.broker_name || 'your broker'} doesn't offer ${signal.pair}`;
  else if (account.require_stop_loss && !signal.stop_loss) rejectReason = 'the signal had no stop loss and your rules require one';
  else {
    const open = await query(
      `SELECT CAST(COUNT(*) AS SIGNED) AS n FROM trade_requests r JOIN signals s ON s.id = r.signal_id
        WHERE r.account_id = $1 AND r.status = 'executed' AND s.status = 'open'`,
      [account.id],
    );

    if (open.rows[0].n >= account.max_open_trades) rejectReason = `you already have ${open.rows[0].n} open trades (your limit is ${account.max_open_trades})`;
  }

  const insertRes = await query(
    `INSERT IGNORE INTO trade_requests (user_id, account_id, signal_id, status, volume, symbol, error, expires_at, decided_at, decided_via, take_profit, stake)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [account.user_id, account.id, signal.id, rejectReason ? 'rejected' : 'pending', volume, symbol || signal.pair, rejectReason, expires, rejectReason ? new Date() : null, rejectReason ? 'rules' : null, takeProfit, isDeriv ? volume : null],
  );
  let req = null;
  if (insertRes.affectedRows > 0 || insertRes.rowCount > 0) {
    const { rows } = await query(
      `SELECT * FROM trade_requests WHERE account_id = $1 AND signal_id = $2`,
      [account.id, signal.id],
    );
    req = rows[0];
  }

  if (!req || rejectReason || manual) return req;
  if (account.mode === 'auto') return decide(req.id, account.user_id, 'approve', 'auto');
  await notify(req, signal, account);
  return req;
}


/** Called when the scanner logs a new signal. Returns how many trade requests were created. */
export async function fanOut(signal) {
  if (signal.status !== 'open') return 0;
  // Code-locked signals are only placed when the subscriber pastes their personal trade code.
  if (signal.premium) return 0;
  const { rows: accounts } = await query(
    `SELECT a.* FROM trading_accounts a
       JOIN subscriptions s ON s.user_id = a.user_id
      WHERE a.enabled AND a.status = 'connected' AND a.risk_accepted_at IS NOT NULL
        AND s.status IN ('active', 'trialing') AND (s.current_period_end IS NULL OR s.current_period_end > now())
        AND (a.allowed_pairs IS NULL OR JSON_LENGTH(a.allowed_pairs) = 0 OR JSON_CONTAINS(a.allowed_pairs, JSON_QUOTE($1)))`,
    [signal.pair],
  );
  let created = 0;
  for (const account of accounts) {
    try {
      if (await createRequest(signal, account)) created += 1;
    } catch (err) {
      console.error(`[execution] request for account ${account.id}:`, err.message);
    }
  }
  return created;
}

/**
 * Approve or skip a pending request. Safe against double clicks and races: only the first decision
 * on a still-pending, unexpired request wins.
 */
export async function decide(requestId, userId, action, via) {
  if (!/^[0-9a-f-]{36}$/i.test(String(requestId))) throw new HttpError(404, 'NOT_FOUND', 'Trade request not found.');
  const { rows } = await query(
    `UPDATE trade_requests
        SET status = CASE WHEN $3 = 'approve' THEN 'executing' ELSE 'skipped' END,
            decided_via = $4, decided_at = now()
      WHERE id = $1 AND user_id = $2 AND status = 'pending' AND expires_at > now()
      RETURNING *`,
    [requestId, userId, action, via],
  );
  let req = rows[0];
  if (!req) {
    const current = await query(`SELECT * FROM trade_requests WHERE id = $1 AND user_id = $2`, [requestId, userId]);
    if (!current.rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Trade request not found.');
    return current.rows[0]; // already decided or expired
  }

  if (action === 'approve') {
    const signal = (await query(`SELECT * FROM signals WHERE id = $1`, [req.signal_id])).rows[0];
    const account = (await query(`SELECT * FROM trading_accounts WHERE id = $1`, [req.account_id])).rows[0];
    let update;
    if (!signal || signal.status !== 'open') {
      update = { status: 'failed', error: 'the signal has already closed' };
    } else if (!account || account.status !== 'connected' || !adapters[account.kind]) {
      update = { status: 'failed', error: 'the trading account is not connected' };
    } else {
      try {
        const result = await adapters[account.kind].placeOrder(account, {
          direction: signal.direction,
          symbol: req.symbol,
          volume: Number(req.volume),
          stopLoss: n(signal.stop_loss),
          takeProfit: n(req.take_profit) ?? n(signal.take_profit),
          entryPrice: n(signal.entry_price),
        });
        update = { status: 'executed', broker_order_id: result.orderId, fill_price: result.price };
      } catch (err) {
        update = { status: 'failed', error: String(err.message || err).slice(0, 300) };
      }
    }
    const done = await query(
      `UPDATE trade_requests SET status = $2, broker_order_id = $3, fill_price = $4, error = $5,
              executed_at = CASE WHEN $2 = 'executed' THEN now() ELSE NULL END
        WHERE id = $1 RETURNING *`,
      [req.id, update.status, update.broker_order_id || null, update.fill_price ?? null, update.error || null],
    );
    req = done.rows[0];
  }
  await updateNotifications(req);
  return req;
}

/** Pending requests past their approval window, or whose signal closed, become "expired". */
/** Pending requests past their approval window, or whose signal closed, become "expired". */
export async function expirePending() {
  const { rows } = await query(
    `SELECT r.*
       FROM trade_requests r
       JOIN signals s ON s.id = r.signal_id
      WHERE r.status = 'pending' AND (r.expires_at <= NOW() OR s.status <> 'open')`,
  );
  if (!rows.length) return 0;

  await query(
    `UPDATE trade_requests r
       JOIN signals s ON s.id = r.signal_id
        SET r.status = 'expired', r.decided_at = NOW()
      WHERE r.status = 'pending' AND (r.expires_at <= NOW() OR s.status <> 'open')`,
  );

  for (const req of rows) {
    await updateNotifications({ ...req, status: 'expired' }).catch(() => {});
  }
  return rows.length;
}


/** Approve/Skip pressed in Telegram. Only the subscriber whose Telegram is linked can decide. */
export async function handleTelegramCallback(cq) {
  const m = /^ex:([as]):([0-9a-f-]{36})$/.exec(cq.data || '');
  if (!m) return;
  const req = (await query(`SELECT user_id FROM trade_requests WHERE id = $1`, [m[2]])).rows[0];
  const link = req && (await getLinks(req.user_id)).telegram;
  if (!req || !link || link.external_id !== String(cq.from.id)) {
    await telegram.answerCallback(cq.id, "This trade isn't yours to approve.").catch(() => {});
    return;
  }
  const done = await decide(m[2], req.user_id, m[1] === 'a' ? 'approve' : 'skip', 'telegram');
  const msg = { executed: 'Order placed.', failed: 'Order not placed. See the message.', skipped: 'Skipped.', expired: 'Too late, this request expired.' };
  await telegram.answerCallback(cq.id, msg[done.status] || 'Done.').catch(() => {});
}

/** Approve/Skip pressed in Discord. Returns the immediate interaction response. */
export async function handleDiscordComponent(interaction) {
  const m = /^ex:([as]):([0-9a-f-]{36})$/.exec(interaction.data?.custom_id || '');
  const discordUserId = interaction.user?.id || interaction.member?.user?.id;
  if (!m) return { type: 6 };
  const req = (await query(`SELECT user_id FROM trade_requests WHERE id = $1`, [m[2]])).rows[0];
  const link = req && (await getLinks(req.user_id)).discord;
  if (!req || !link || link.external_id !== String(discordUserId)) {
    return { type: 4, data: { content: "This trade isn't yours to approve.", flags: 64 } };
  }
  // Acknowledge now (Discord wants an answer within 3 s); the message is edited with the result.
  setImmediate(() => decide(m[2], req.user_id, m[1] === 'a' ? 'approve' : 'skip', 'discord').catch((err) => console.error('[execution] discord decide:', err.message)));
  return { type: 6 };
}

/** Expire pending requests when a signal closes or gets cancelled. */
export async function expireForSignal(signalId) {
  const { rows } = await query(
    `SELECT * FROM trade_requests WHERE signal_id = $1 AND status = 'pending'`,
    [signalId],
  );
  if (!rows.length) return 0;

  await query(
    `UPDATE trade_requests
        SET status = 'expired', decided_at = NOW()
      WHERE signal_id = $1 AND status = 'pending'`,
    [signalId],
  );

  for (const req of rows) {
    await updateNotifications({ ...req, status: 'expired' }).catch(() => {});
  }
  return rows.length;
}




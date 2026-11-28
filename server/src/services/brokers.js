// Broker adapters. Each one places a market order with stop loss / take profit for a signal.
// Add more brokers by adding an adapter with the same shape: { placeOrder(account, order) }.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/util.js';
import { open } from '../lib/secretbox.js';

// ---------------------------------------------------------------------------
// MetaApi: MT4 / MT5 (https://metaapi.cloud/docs)
// ---------------------------------------------------------------------------
const PROVISIONING = 'https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai';
const clientApi = (region) => `https://mt-client-api-v1.${region || config.execution.metaapiRegion}.agiliumtrade.ai`;
const metaHeaders = () => ({ 'auth-token': config.execution.metaapiToken, 'Content-Type': 'application/json', Accept: 'application/json' });

async function metaCall(url, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(url, { method, headers: { ...metaHeaders(), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export const metaapi = {
  /**
   * Creates the MetaApi account WITHOUT login or password (a draft), then returns a secure link where the
   * subscriber enters them on MetaApi's own site. Our server never sees their MT password.
   */
  async createDraft({ name, server, platform, login }) {
    const transactionId = crypto.randomBytes(16).toString('hex'); // 32 chars, required by MetaApi
    const { ok, status, data } = await metaCall(`${PROVISIONING}/users/current/accounts`, {
      method: 'POST',
      headers: { 'transaction-id': transactionId },
      // With the login (account number) already filled in, the subscriber only types the password on MetaApi's page.
      body: { name, server, platform, ...(login ? { login } : {}), magic: 20261115, region: config.execution.metaapiRegion, reliability: 'regular', type: 'cloud-g2' },
    });
    if (!ok && status !== 202) throw new HttpError(502, 'BROKER_ERROR', data.message || 'Could not create the trading account connection.');
    if (!data.id) throw new HttpError(502, 'BROKER_ERROR', 'The trading account is still being set up. Try again in a minute.');
    return { id: data.id };
  },

  async configurationLink(accountId) {
    const { ok, data } = await metaCall(`${PROVISIONING}/users/current/accounts/${accountId}/configuration-link?ttlInDays=1`, { method: 'PUT' });
    if (!ok || !data.configurationLink) throw new HttpError(502, 'BROKER_ERROR', 'Could not create the secure login link.');
    return data.configurationLink;
  },

  async status(accountId) {
    const { ok, data } = await metaCall(`${PROVISIONING}/users/current/accounts/${accountId}`);
    if (!ok) throw new HttpError(502, 'BROKER_ERROR', 'Could not check the trading account.');
    let status = 'connecting';
    if (data.state === 'DRAFT') status = 'pending_setup';
    else if (data.state === 'DEPLOYED' && data.connectionStatus === 'CONNECTED') status = 'connected';
    else if (data.connectionStatus === 'DISCONNECTED_FROM_BROKER') status = 'error';
    return { status, login: data.login || null, region: data.region || null, detail: data.connectionStatus || data.state };
  },

  async remove(accountId) {
    await metaCall(`${PROVISIONING}/users/current/accounts/${accountId}`, { method: 'DELETE' }).catch(() => {});
  },

  async placeOrder(account, order) {
    const { ok, data } = await metaCall(`${clientApi(account.region)}/users/current/accounts/${account.broker_account_id}/trade`, {
      method: 'POST',
      body: {
        actionType: order.direction === 'buy' ? 'ORDER_TYPE_BUY' : 'ORDER_TYPE_SELL',
        symbol: order.symbol,
        volume: order.volume,
        ...(order.stopLoss ? { stopLoss: order.stopLoss } : {}),
        ...(order.takeProfit ? { takeProfit: order.takeProfit } : {}),
        comment: 'AI Scanner',
      },
    });
    if (!ok || data.stringCode !== 'TRADE_RETCODE_DONE') {
      throw new Error(data.message || data.stringCode || 'The broker rejected the order.');
    }
    return { orderId: data.orderId || data.positionId || null, price: null };
  },
};

// ---------------------------------------------------------------------------
// OANDA v20 REST API
// ---------------------------------------------------------------------------
const oandaHost = (env) => (env === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com');

export const oanda = {
  async verify({ accountId, token, environment }) {
    const res = await fetch(`${oandaHost(environment)}/v3/accounts/${encodeURIComponent(accountId)}/summary`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new HttpError(400, 'BROKER_LOGIN_FAILED', 'OANDA did not accept that account ID and API token. Check both and the Practice/Live setting.');
    const data = await res.json().catch(() => ({}));
    return { currency: data.account?.currency || null };
  },

  async placeOrder(account, order) {
    const token = open(account.credentials_enc);
    const units = Math.round(order.volume * 100000) * (order.direction === 'buy' ? 1 : -1); // 1 lot = 100,000 units
    const res = await fetch(`${oandaHost(account.environment)}/v3/accounts/${encodeURIComponent(account.broker_account_id)}/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order: {
          type: 'MARKET',
          instrument: order.symbol,
          units: String(units),
          timeInForce: 'FOK',
          positionFill: 'DEFAULT',
          ...(order.stopLoss ? { stopLossOnFill: { price: String(order.stopLoss) } } : {}),
          ...(order.takeProfit ? { takeProfitOnFill: { price: String(order.takeProfit) } } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.orderFillTransaction) {
      throw new Error(data.orderCancelTransaction?.reason || data.errorMessage || 'OANDA rejected the order.');
    }
    return { orderId: data.orderFillTransaction.id, price: Number(data.orderFillTransaction.price) || null };
  },
};

// ---------------------------------------------------------------------------
// Deriv: Multipliers contracts through Deriv's WebSocket API, with the subscriber's API token
// (Read + Trade scopes). Signals are built on Deriv prices, so every market the desk scans,
// synthetic indices included, can be traded here.
// ---------------------------------------------------------------------------
const DERIV_WS = () => `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(config.execution.derivAppId)}`;

/** One short-lived authorised connection per call: open, authorize, run the steps, close. */
export async function derivSession(token, steps, { timeoutMs = 20000 } = {}) {
  if (typeof WebSocket === 'undefined') throw new Error('This server needs Node.js 22 or newer for Deriv trading.');
  const ws = new WebSocket(DERIV_WS());
  let id = 0;
  const waiting = new Map();
  const timer = setTimeout(() => {
    waiting.forEach((w) => w.reject(new Error('Deriv did not answer in time.')));
    try { ws.close(); } catch { /* closed */ }
  }, timeoutMs);
  ws.onmessage = (e) => {
    let d;
    try { d = JSON.parse(typeof e.data === 'string' ? e.data : String(e.data)); } catch { return; }
    const w = waiting.get(d.req_id);
    if (!w) return;
    waiting.delete(d.req_id);
    if (d.error) w.reject(Object.assign(new Error(d.error.message || d.error.code), { code: d.error.code }));
    else w.resolve(d);
  };
  const send = (msg) =>
    new Promise((resolve, reject) => {
      const reqId = ++id;
      waiting.set(reqId, { resolve, reject });
      ws.send(JSON.stringify({ ...msg, req_id: reqId }));
    });
  try {
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error("Couldn't reach Deriv."));
    });
    const auth = await send({ authorize: token }).catch((err) => {
      throw new HttpError(400, 'BROKER_LOGIN_FAILED', /token/i.test(err.message) || err.code === 'InvalidToken' ? 'Deriv did not accept that API token. Create one with Read and Trade access and paste all of it.' : err.message);
    });
    return await steps(send, auth.authorize);
  } finally {
    clearTimeout(timer);
    try { ws.close(); } catch { /* closed */ }
  }
}

const money = (x) => Math.round(x * 100) / 100;

/**
 * Multipliers P/L ≈ stake × multiplier × (price move ÷ entry). That turns the signal's stop and target
 * prices into the stop-loss and take-profit amounts Deriv expects. Deriv never loses more than the stake.
 */
export function derivLimits({ stake, multiplier, entry, stopLoss, takeProfit }) {
  if (!entry) return {};
  const amount = (price) => money((stake * multiplier * Math.abs(price - entry)) / entry);
  const out = {};
  if (stopLoss) out.stop_loss = Math.max(0.1, Math.min(stake, amount(stopLoss)));
  if (takeProfit) out.take_profit = Math.max(0.1, amount(takeProfit));
  return out;
}

export const deriv = {
  async verify({ accountId, token }) {
    return derivSession(token, async (send, a) => {
      if (accountId && a.loginid.toUpperCase() !== accountId.toUpperCase()) {
        const others = (a.account_list || []).map((x) => x.loginid).join(', ');
        throw new HttpError(400, 'WRONG_ACCOUNT', `That token belongs to ${a.loginid}${others ? ` (accounts: ${others})` : ''}, not ${accountId}. Create the token while ${accountId} is selected on Deriv.`);
      }
      if (!(a.scopes || []).includes('trade')) throw new HttpError(400, 'NO_TRADE_SCOPE', 'That token can read but not trade. Create a new token with the Trade scope ticked.');
      return { loginid: a.loginid, currency: a.currency || 'USD', virtual: Boolean(a.is_virtual), balance: Number(a.balance) };
    });
  },

  async placeOrder(account, order) {
    const token = open(account.credentials_enc);
    const stake = Number(account.stake);
    const multiplier = Number(account.multiplier);
    return derivSession(token, async (send, a) => {
      const limit = derivLimits({ stake, multiplier, entry: order.entryPrice, stopLoss: order.stopLoss, takeProfit: order.takeProfit });
      const r = await send({
        buy: 1,
        price: stake,
        parameters: {
          amount: stake,
          basis: 'stake',
          contract_type: order.direction === 'buy' ? 'MULTUP' : 'MULTDOWN',
          currency: a.currency || account.currency || 'USD',
          multiplier,
          symbol: order.symbol,
          ...(Object.keys(limit).length ? { limit_order: limit } : {}),
        },
      }).catch((err) => {
        throw new Error(/multiplier/i.test(err.message) ? `${err.message} Change the multiplier for this account.` : err.message);
      });
      return { orderId: String(r.buy.contract_id), price: null };
    });
  },
};

// ---------------------------------------------------------------------------
// Paper: simulated fills, for trying the flow without a broker
// ---------------------------------------------------------------------------
export const paper = {
  async placeOrder(account, order) {
    return { orderId: `paper-${crypto.randomBytes(4).toString('hex')}`, price: order.entryPrice || null };
  },
};

export const adapters = { metaapi, oanda, deriv, paper };

/** The signal's Deriv symbol: desk signals carry it; API signals are mapped from the pair. */
export function derivSymbol(signal) {
  if (signal.symbol) return signal.symbol;
  const fx = /^([A-Z]{3})\/([A-Z]{3})$/.exec(signal.pair || '');
  if (fx) return `frx${fx[1]}${fx[2]}`;
  const c = /^([A-Z0-9]{2,6})\/(USDT?)$/.exec(signal.pair || '');
  return c ? `cry${c[1]}USD` : null;
}

/**
 * The symbol to trade at this broker, or null when the broker doesn't offer the market.
 * EUR/USD → EURUSD + suffix (MetaTrader), EUR_USD (OANDA), frxEURUSD (Deriv).
 * Synthetic indices ("Volatility 75 Index") only exist on Deriv and Deriv MT5.
 */
export function brokerSymbol(account, signal) {
  const pair = typeof signal === 'string' ? signal : signal.pair;
  if (account.kind === 'deriv') return derivSymbol(typeof signal === 'string' ? { pair } : signal);
  const [base, quote] = pair.split('/');
  if (!quote) {
    if (account.kind === 'paper') return pair;
    // A named Deriv index: only Deriv's own MT5 servers list it, under the same name.
    return account.kind === 'metaapi' && /deriv/i.test(account.server || '') ? pair : null;
  }
  if (account.kind === 'oanda') return `${base}_${quote}`;
  return `${base}${quote}${account.symbol_suffix || ''}`;
}

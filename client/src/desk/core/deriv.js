/* Deriv market data (public WebSocket) and the trading-account link */
import { TF } from "./ind.js";
import { cfg, saveCfg, emit, toast } from "./store.js";

const ENDPOINTS = [
  { name: "Deriv public API", url: "wss://api.derivws.com/trading/v1/options/ws/public" },
  { name: "Deriv legacy API", url: "wss://ws.derivws.com/websockets/v3?app_id=1089" },
  { name: "Deriv legacy API (alt)", url: "wss://ws.binaryws.com/websockets/v3?app_id=1089" },
  { name: "Deriv legacy API (backup)", url: "wss://wss.derivws.com/websockets/v3?app_id=1089" },
];
let ws = null, reqId = 1, pingT = null, epIdx = 0;
const pending = new Map();
export const conn = { state: "wait", text: "Connecting…", detail: "" };
export let symbols = [], symMap = {};
export const live = {};
const tickHandlers = [], connectHandlers = [];
export const onTick = f => tickHandlers.push(f);
export const onConnected = f => connectHandlers.push(f);
export const isOnline = () => !!ws && ws.readyState === 1;

function setConn(state, text, detail) { Object.assign(conn, { state, text, detail: detail || text }); emit("conn"); }
function openOne(ep) {
  return new Promise((res, rej) => {
    let done = false, s;
    try { s = new WebSocket(ep.url); } catch (e) { return rej(e); }
    const to = setTimeout(() => { if (!done) { done = true; try { s.close(); } catch (e) { /**/ } rej(new Error("timed out")); } }, 9000);
    s.onopen = () => { if (done) return; done = true; clearTimeout(to); res(s); };
    s.onerror = () => { if (done) return; done = true; clearTimeout(to); rej(new Error("refused")); };
  });
}
export async function connect() {
  for (let n = 0; n < ENDPOINTS.length; n++) {
    const ep = ENDPOINTS[(epIdx + n) % ENDPOINTS.length];
    setConn("wait", "Connecting…", `Connecting to ${ep.name}`);
    try {
      ws = await openOne(ep);
      epIdx = (epIdx + n) % ENDPOINTS.length;
      setConn("ok", "Live", `Live data from ${ep.name}`);
      ws.onmessage = e => {
        let d; try { d = JSON.parse(e.data); } catch (x) { return; }
        if (d.tick && d.tick.symbol) handleTick(d.tick, d.subscription);
        const p = pending.get(d.req_id); if (!p) return;
        pending.delete(d.req_id); clearTimeout(p.t);
        d.error ? p.rej(new Error(d.error.message || d.error.code)) : p.res(d);
      };
      ws.onclose = () => {
        clearInterval(pingT);
        setConn("wait", "Reconnecting…", "Connection dropped, reconnecting");
        pending.forEach(p => p.rej(new Error("connection closed"))); pending.clear();
        setTimeout(() => connect().catch(() => {}), 3000);
      };
      clearInterval(pingT);
      pingT = setInterval(() => send({ ping: 1 }).catch(() => {}), 30000);
      if (!symbols.length) await loadSymbols();
      for (const [sym, s] of subs) { s.id = null; startSub(sym, s); }
      connectHandlers.forEach(f => { try { f(); } catch (e) { /**/ } });
      return;
    } catch (e) { /* try the next endpoint */ }
  }
  setConn("bad", "Offline", "Can't reach Deriv. Retrying every 15 seconds");
  setTimeout(() => connect().catch(() => {}), 15000);
  throw new Error("offline");
}
export function send(msg) {
  return new Promise((res, rej) => {
    if (!ws || ws.readyState !== 1) return rej(new Error("not connected"));
    const id = reqId++; msg.req_id = id;
    const t = setTimeout(() => { pending.delete(id); rej(new Error("timed out")); }, 20000);
    pending.set(id, { res, rej, t });
    ws.send(JSON.stringify(msg));
  });
}
async function loadSymbols() {
  const d = await send({ active_symbols: "brief" });
  const nice = x => String(x || "other").replace(/_/g, " ").replace(/\b\w/g, m => m.toUpperCase());
  symbols = (d.active_symbols || []).map(s => {
    const sym = s.symbol || s.underlying_symbol, market = s.market || "other";
    return { sym, name: s.display_name || s.underlying_symbol_name || sym, market, mname: s.market_display_name || nice(market), sub: s.submarket_display_name || nice(s.submarket), pip: +(s.pip || s.pip_size) || 0, open: s.exchange_is_open == null ? true : !!+s.exchange_is_open };
  }).filter(s => s.sym);
  symMap = Object.fromEntries(symbols.map(s => [s.sym, s]));
  emit("symbols");
}
export function dpOf(sym) { const s = symMap[sym]; return s && s.pip ? Math.max(0, Math.min(8, Math.round(-Math.log10(s.pip)))) : null; }
export const nameOf = sym => symMap[sym]?.name || sym;

const cache = new Map();
export async function getC(sym, tf, maxAge = 30000, count = 300) {
  const k = sym + "|" + tf + "|" + count, h = cache.get(k);
  if (h && Date.now() - h.at < maxAge) return h.c;
  const d = await send({ ticks_history: sym, style: "candles", granularity: TF[tf], count, end: "latest", adjust_start_time: 1 });
  const cs = d.candles || d.history?.candles || [];
  const c = { open: cs.map(x => +x.open), high: cs.map(x => +x.high), low: cs.map(x => +x.low), close: cs.map(x => +x.close), epoch: cs.map(x => +x.epoch) };
  cache.set(k, { at: Date.now(), c });
  return c;
}
export function closedView(c) { if (!cfg.closedOnly || c.close.length < 3) return c; const o = {}; for (const k in c) o[k] = c[k].slice(0, -1); return o; }
export async function getTicks(sym, count = 5000) {
  const d = await send({ ticks_history: sym, style: "ticks", count, end: "latest" });
  const h = d.history || {};
  return { prices: (h.prices || []).map(Number), times: (h.times || []).map(Number) };
}
export async function livePrice(sym) {
  if (live[sym] != null) return live[sym];
  try { const d = await send({ ticks_history: sym, style: "ticks", count: 1, end: "latest" }); const p = +(d.history?.prices || [])[0]; return isFinite(p) ? p : null; }
  catch (e) { return null; }
}

/* live tick subscriptions shared by every screen */
const subs = new Map();
export function want(sym, why) { let s = subs.get(sym); if (!s) { s = { id: null, why: new Set() }; subs.set(sym, s); s.why.add(why); startSub(sym, s); } else s.why.add(why); }
export function unwant(sym, why) { const s = subs.get(sym); if (!s) return; s.why.delete(why); if (!s.why.size) { subs.delete(sym); if (s.id) send({ forget: s.id }).catch(() => {}); } }
function startSub(sym, s) { send({ ticks: sym, subscribe: 1 }).then(d => { s.id = d.subscription?.id || null; }).catch(() => {}); }
function handleTick(tk, sub) {
  const q = +tk.quote, sym = tk.symbol; if (!isFinite(q)) return;
  live[sym] = q;
  const s = subs.get(sym); if (s && sub?.id) s.id = sub.id;
  for (const f of tickHandlers) { try { f(sym, q, (tk.epoch || 0) * 1000 || Date.now()); } catch (e) { /**/ } }
  emit("tick");
}

/* ---------- linking a Deriv trading account ---------- */
export const dacc = { status: "off", info: null, bal: null, cur: "USD", err: "", hint: "", ws: null, want: false, req: null, symField: "symbol", accounts: [] };
const pocHandlers = [];
export const onContract = f => pocHandlers.push(f);
function miniClient(sock) {
  let id = 1; const p = new Map();
  sock.onmessage = e => {
    let d; try { d = JSON.parse(e.data); } catch (x) { return; }
    if (d.msg_type === "balance" && d.balance && !d.error) { dacc.bal = +d.balance.balance; if (d.balance.currency) dacc.cur = d.balance.currency; emit("dacc"); }
    if (d.msg_type === "proposal_open_contract" && d.proposal_open_contract && !d.error) pocHandlers.forEach(f => { try { f(d.proposal_open_contract); } catch (x) { /**/ } });
    const q = p.get(d.req_id); if (q) { p.delete(d.req_id); d.error ? q.rej(new Error(d.error.message || d.error.code)) : q.res(d); }
  };
  return m => new Promise((res, rej) => {
    const r = id++; m.req_id = r; p.set(r, { res, rej }); sock.send(JSON.stringify(m));
    setTimeout(() => { if (p.has(r)) { p.delete(r); rej(new Error("timed out")); } }, 15000);
  });
}
function ready(sock, req, info, field) {
  Object.assign(dacc, { ws: sock, req, info, symField: field, status: "on", err: "", hint: "" });
  req({ balance: 1, subscribe: 1 }).catch(() => {});
  const ping = setInterval(() => { if (sock.readyState === 1) req({ ping: 1 }).catch(() => {}); else clearInterval(ping); }, 30000);
  sock.onclose = () => {
    clearInterval(ping); if (dacc.ws !== sock) return;
    dacc.ws = null; dacc.req = null;
    if (dacc.want) { dacc.status = "connecting"; emit("dacc"); setTimeout(() => { if (dacc.want) linkDeriv(); }, 5000); }
  };
  emit("dacc");
  toast(`Connected to Deriv account ${info.loginid}`, "buy");
}
export function unlinkDeriv() {
  dacc.want = false; dacc.req = null;
  const s = dacc.ws; dacc.ws = null; if (s) try { s.close(); } catch (e) { /**/ }
  Object.assign(dacc, { status: "off", info: null, err: "", hint: "" }); emit("dacc");
}
export async function linkDeriv() {
  unlinkDeriv();
  dacc.want = true; dacc.status = "connecting"; emit("dacc");
  try {
    if (cfg.derivMethod === "classic") await linkClassic(cfg.derivToken.trim());
    else await linkNew();
  } catch (e) { dacc.want = false; dacc.status = "error"; dacc.err = e.message; emit("dacc"); }
}
async function linkClassic(token) {
  if (!token) throw new Error("Paste your Deriv API token first.");
  if (/^pat_/.test(token)) throw new Error("That's a new-style token (pat_…). Choose “New Deriv API” and also enter your App ID.");
  let refused = 0, tried = 0, last = "";
  for (const ep of ENDPOINTS.filter(e => /websockets\/v3/.test(e.url))) {
    tried++;
    let sock; try { sock = await openOne(ep); } catch (e) { refused++; continue; }
    const req = miniClient(sock);
    try {
      const a = await req({ authorize: token });
      dacc.bal = +a.authorize.balance; dacc.cur = a.authorize.currency;
      ready(sock, req, a.authorize, "symbol"); return;
    } catch (e) {
      try { sock.close(); } catch (x) { /**/ }
      last = /invalid|token/i.test(e.message) ? "Deriv rejected that token. Check you copied all of it, or create a new one." : e.message;
      if (/invalid|token/i.test(e.message)) break;
    }
  }
  if (refused === tried) throw new Error("Deriv's older API refused the connection. Choose “New Deriv API” and connect with an App ID and a personal access token.");
  throw new Error(last || "Couldn't connect.");
}
const DAPI = "https://api.derivws.com";
async function linkNew() {
  const appId = cfg.derivAppId.trim(), pat = cfg.derivPat.trim();
  if (!appId || !pat) throw new Error("Enter both the App ID and the personal access token.");
  const H = { Authorization: "Bearer " + pat, "Deriv-App-ID": appId, "Content-Type": "application/json" };
  let step = "reach Deriv's account service";
  const jfetch = async (url, opt) => {
    const r = await fetch(url, opt); const j = await r.json().catch(() => ({}));
    if (!r.ok) { const m = j.errors?.[0]?.message || j.error?.message || j.message || ""; const e = new Error(m || "Deriv replied with error " + r.status); e.status = r.status; throw e; }
    return j;
  };
  try {
    step = "load your accounts";
    const j = await jfetch(DAPI + "/trading/v1/options/accounts", { headers: H });
    const arr = Array.isArray(j.data) ? j.data : Array.isArray(j) ? j : (j.data?.accounts || j.accounts || []);
    const list = arr.map(a => ({ id: a.account_id || a.accountId || a.id || a.loginid, demo: /demo|virtual/i.test(a.account_type || a.type || "") || +a.is_virtual === 1, cur: a.currency || "USD", bal: +a.balance })).filter(a => a.id);
    if (!list.length) throw new Error("No Options trading accounts were found for this token.");
    dacc.accounts = list;
    const acc = list.find(a => a.id === cfg.derivAcctId) || list[0];
    cfg.derivAcctId = acc.id; saveCfg();
    step = "get a trading connection link";
    const o = await jfetch(`${DAPI}/trading/v1/options/accounts/${encodeURIComponent(acc.id)}/otp`, { method: "POST", headers: H });
    const url = o.data?.url || o.url; if (!url) throw new Error("Deriv didn't return a connection link.");
    step = "open the trading connection";
    const sock = await openOne({ name: "Deriv trading", url }); const req = miniClient(sock);
    dacc.bal = acc.bal; dacc.cur = acc.cur;
    ready(sock, req, { loginid: acc.id, is_virtual: acc.demo || /\/ws\/demo/.test(url), currency: acc.cur }, "underlying_symbol");
  } catch (e) {
    if (e instanceof TypeError) throw new Error(`Couldn't ${step}: the browser blocked the request. Open the app from its https address, not as a file.`);
    if (e.status === 401) throw new Error(`Couldn't ${step}: Deriv didn't accept the token or App ID. The token starts with pat_.`);
    if (e.status === 403) throw new Error(`Couldn't ${step}: the token is missing trade access. Create a new token with trade access.`);
    throw new Error(`Couldn't ${step}: ${e.message}`);
  }
}

/* multiplier choices Deriv offers for a market */
const MULT_FALLBACK = [1, 2, 3, 5, 10, 20, 30, 40, 50, 100, 150, 200, 300, 400, 500, 800, 1000, 1500, 2000];
const multCache = {};
export async function getMults(sym) {
  if (multCache[sym]) return multCache[sym];
  let list = null; const q = dacc.req || send;
  try {
    const m = { contracts_for: sym }; if (dacc.req) m.currency = dacc.cur || "USD";
    const d = await q(m); const av = d.contracts_for?.available || [];
    const x = av.find(a => /MULTUP/.test(a.contract_type) && Array.isArray(a.multiplier_range));
    if (x) list = x.multiplier_range.map(Number).filter(isFinite);
  } catch (e) { /* fall back */ }
  return (multCache[sym] = (list && list.length ? list : MULT_FALLBACK).slice().sort((a, b) => a - b));
}

/* Claude, for the AI features (needs the user's own Anthropic API key) */
export async function askClaude(prompt, max = 1500) {
  const key = cfg.apiKey; if (!key) throw new Error("no key");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: max, messages: [{ role: "user", content: prompt }] }),
  });
  const j = await res.json(); if (!res.ok) throw new Error(j.error?.message || res.status);
  return j.content.map(b => b.text || "").join("");
}

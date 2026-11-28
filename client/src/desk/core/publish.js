/* Publishing: desk signals → paying subscribers (dashboard, Telegram channel, Discord #signals, auto-trading).
   Each desk signal carries sig.pub = { state, id, tpHit, sl, closed, err } so nothing is sent twice. */
import { load, save, emit, toast, sync } from "./store.js";
import { signals, saveSignals, riskOf } from "./engine.js";
import { symMap, dpOf } from "./deriv.js";

export let pubCfg = { mode: "auto", since: 0 };
export const pubState = { busy: false, err: "" };
export function savePub() { save("dtd_publish", pubCfg); emit("pub"); }
export function setPubMode(mode) {
  pubCfg.mode = mode;
  if (mode === "auto") pubCfg.since = Date.now(); // never back-publish old signals
  savePub();
}

/* frxEURUSD → EUR/USD, frxXAUUSD → XAU/USD, cryBTCUSD → BTC/USD, R_75 → its Deriv name */
export function pairOf(sym) {
  let m = /^frx([A-Z]{3})([A-Z]{3})$/.exec(sym);
  if (m) return `${m[1]}/${m[2]}`;
  m = /^cry([A-Z0-9]{2,6})(USD|USDT|EUR)$/.exec(sym);
  if (m) return `${m[1]}/${m[2]}`;
  return (symMap[sym]?.name || sym).replace(/[^A-Za-z0-9 ./()+-]/g, "").slice(0, 40);
}
function pipSize(sym) {
  if (/^frx\w{3}JPY$/.test(sym)) return 0.01;
  if (/^frxXAU/.test(sym)) return 0.1;
  if (/^frxXAG/.test(sym)) return 0.01;
  if (/^frx/.test(sym)) return 0.0001;
  return null; // synthetics and crypto: R is the measure
}
/* Prices at the market's own precision (the engine works in raw floats: 1.0733630000000001). */
function rnd(sym, x) {
  if (x == null || !isFinite(x)) return null;
  const dp = dpOf(sym);
  return dp == null ? +(+x).toPrecision(8) : +(+x).toFixed(dp);
}
const canPublish = s => s.status !== "pending" && !/^Missed|^Cancelled/.test(s.reason || "");

async function post(path, body) {
  const r = await fetch("/api/admin" + path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.message || "Server error " + r.status); e.code = j.error; e.status = r.status; throw e; }
  return j;
}

export async function publishNow(s) {
  if (!canPublish(s)) { toast("Limit signals are published once the limit fills.", "sell"); return false; }
  try {
    const j = await post("/desk/signals", {
      deskId: s.id, symbol: s.sym, pair: pairOf(s.sym), direction: s.dir > 0 ? "buy" : "sell",
      entry: rnd(s.sym, s.entry), stopLoss: rnd(s.sym, s.sl0), targets: s.tps.map(t => rnd(s.sym, t)), timeframe: s.tf, score: s.score, setup: s.setup || null, issuedAt: s.filledAt || s.created,
    });
    s.pub = { state: "sent", id: j.signal.id, tpHit: 0, sl: s.sl0, closed: false, at: Date.now(), trades: j.tradeRequests || 0 };
    if (j.created) toast(`Published ${s.dir > 0 ? "BUY" : "SELL"} ${s.name} to subscribers${j.tradeRequests ? ` · ${j.tradeRequests} auto-trade request${j.tradeRequests > 1 ? "s" : ""}` : ""}`, "buy");
  } catch (e) {
    s.pub = { state: e.code === "ALREADY_OPEN" ? "skipped" : "error", err: e.message, at: Date.now() };
    if (e.code !== "ALREADY_OPEN") toast("Couldn't publish: " + e.message, "sell");
  }
  saveSignals();
  return s.pub.state === "sent";
}

async function pushUpdates(s) {
  const p = s.pub, id = "desk:" + s.id, hit = s.hit.filter(Boolean).length;
  if (s.status === "closed") {
    const R = +s.result || 0, risk = riskOf(s), pip = pipSize(s.sym);
    try {
      await post(`/desk/signals/${encodeURIComponent(id)}/close`, {
        resultR: +R.toFixed(2), reason: s.reason, closePrice: rnd(s.sym, s.entry + s.dir * R * risk),
        resultPips: pip ? Math.round((R * risk / pip) * 10) / 10 : null, resolvedAt: s.closedAt,
      });
    } catch (e) { if (e.code !== "ALREADY_RESOLVED") throw e; }
    p.closed = true; return true;
  }
  if (hit > (p.tpHit || 0) || Math.abs(s.sl - (p.sl ?? s.sl0)) > 1e-12) {
    await post(`/desk/signals/${encodeURIComponent(id)}/update`, { tpHit: hit, stopLoss: rnd(s.sym, s.sl) });
    p.tpHit = hit; p.sl = s.sl; return true;
  }
  return false;
}

/* Runs every few seconds on the lead device. */
async function tick() {
  if (!sync.leader || pubState.busy) return;
  pubState.busy = true;
  let ch = false;
  try {
    for (const s of signals) {
      if (!s.pub) {
        if (pubCfg.mode === "auto" && canPublish(s) && s.status !== "closed" && (s.filledAt || s.created) >= pubCfg.since) { await publishNow(s); ch = true; }
        continue;
      }
      if (s.pub.state !== "sent" || s.pub.closed) continue;
      try { if (await pushUpdates(s)) ch = true; pubState.err = ""; }
      catch (e) { pubState.err = e.message; }
    }
  } finally { pubState.busy = false; }
  if (ch) { saveSignals(); emit("pub"); }
}

export function initPublish() {
  pubCfg = Object.assign({ mode: "auto", since: Date.now() }, load("dtd_publish", {}));
  if (!load("dtd_publish")) savePub();
  setInterval(tick, 4000);
}

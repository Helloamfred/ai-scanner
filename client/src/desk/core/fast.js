/* Fast trader: Deriv scanner for Even/Odd digits and Multipliers, with paper, demo and real trading */
import { IND } from "./ind.js";
import { last, sign, r2, pool, beep, money } from "./util.js";
import { load, save, cfg, emit, toast } from "./store.js";
import { symbols, symMap, live, getC, closedView, livePrice, want, unwant, send, dacc, getMults, onTick, onContract } from "./deriv.js";
import { watch } from "./engine.js";

export let fastCfg = {};
export const saveFast = () => { save("dtd_fastcfg", fastCfg); emit("fast"); };
export const VOL_RX = /^(R_\d+|1HZ\d+V)$/;
export const ds = { res: [], dig: {}, busy: false, at: 0, watching: new Set(), payout: {} };
export const dt = { running: false, startedAt: 0, feed: [], busy: false, lastClose: 0, timer: null, wake: null, trades: [], lastWhy: "", confirm: "" };

const dsDec = sym => { const p = symMap[sym]?.pip; return p > 0 ? Math.max(0, Math.round(-Math.log10(p))) : 2; };
export const lastDigit = (sym, q) => { const s = (+q).toFixed(dsDec(sym)); return +s[s.length - 1]; };
export const dsName = sym => symMap[sym]?.name || sym;
export const dtCur = () => fastCfg.mode === "paper" ? "USD" : dacc.cur || "USD";

/* ---------- the fast strategy used to rank Multipliers markets: 15m + 5m trend, 1m trigger ---------- */
export function fastSetup(sym, c1, c5, c15) {
  const n = c1.close.length; if (n < 60 || c5.close.length < 60 || c15.close.length < 60) return { why: "not enough candle history yet" };
  const x = live[sym] ?? last(c1.close);
  const e15a = last(IND.ema(c15.close, 50)), e15b = last(IND.ema(c15.close, 200)), x15 = last(c15.close);
  const bias15 = isFinite(e15b) ? sign(e15a - e15b) : sign(x15 - e15a);
  const e5a = IND.ema(c5.close, 20), e5b = IND.ema(c5.close, 50), bias5 = sign(last(e5a) - last(e5b));
  if (!bias5 || bias5 !== bias15) return { why: "5-minute and 15-minute trends disagree" };
  const dir = bias5, cl = c1.close, E9 = IND.ema(cl, 9), E21 = IND.ema(cl, 21), A1a = IND.atr(c1.high, c1.low, cl, 14), A1 = last(A1a), A5 = last(IND.atr(c5.high, c5.low, c5.close, 14)), rsi = last(IND.rsi(cl, 7));
  if (!(A1 > 0) || !(A5 > 0)) return { why: "waiting for volatility data" };
  const av = A1a.slice(-100).filter(isFinite), mean = av.reduce((a, b) => a + b, 0) / av.length, vr = A1 / mean;
  if (vr > 2.2) return { why: `1-minute volatility is ${vr.toFixed(1)}× normal, too wild`, dir };
  if (vr < 0.5) return { why: `1-minute volatility is ${vr.toFixed(1)}× normal, too quiet`, dir };
  if (dir > 0 ? rsi > 78 : rsi < 22) return { why: `RSI(7) ${rsi.toFixed(0)} is stretched`, dir };
  const i = n - 1, trig = [], up = dir > 0;
  for (let k = i; k >= Math.max(1, i - 2); k--) { if (dir * (E9[k] - E21[k]) > 0 && dir * (E9[k - 1] - E21[k - 1]) <= 0) { if (dir * (cl[i] - E9[i]) > 0 && dir * (cl[i] - E21[i]) > 0 && dir * (cl[i] - c1.open[i]) > 0) trig.push(["EMA 9/21 cross", 15]); break; } }
  if (dir * (E9[i] - E21[i]) > 0 && [i, i - 1, i - 2].some(j => up ? c1.low[j] <= E21[j] : c1.high[j] >= E21[j]) && dir * (cl[i] - c1.open[i]) > 0 && dir * (cl[i] - E9[i]) > 0) trig.push(["pullback to EMA 21", 20]);
  const sw = IND.sweeps(c1, 3).filter(q => q.dir === dir && i - q.t <= 2).pop(); if (sw && dir * (cl[i] - sw.level) > 0) trig.push([`${up ? "sell" : "buy"}-side liquidity sweep`, 20]);
  if (n > 22) { const prev = up ? Math.max(...c1.high.slice(i - 20, i)) : Math.min(...c1.low.slice(i - 20, i)); if (dir * (cl[i] - prev) > 0 && (c1.high[i] - c1.low[i]) >= 1.2 * A1) trig.push(["range breakout", 15]); }
  if (!trig.length) return { why: `trend is ${up ? "up" : "down"} on 5m and 15m, waiting for a 1-minute trigger`, dir };
  const score = Math.min(98, 40 + trig.reduce((a, t) => a + t[1], 0) + (isFinite(e15b) && dir * (x15 - e15b) > 0 ? 10 : 0) + (dir * (last(c5.close) - last(e5a)) > 0 ? 10 : 0) + (vr >= 0.8 && vr <= 1.5 ? 5 : 0));
  return { sym, dir, score, entry: x, ready: true, trigger: trig.map(t => t[0]).join(" + ") };
}
const fastData = async sym => [closedView(await getC(sym, "1m", 8000)), closedView(await getC(sym, "5m", 30000)), closedView(await getC(sym, "15m", 60000))];

export function fastModeBlock() {
  const m = fastCfg.mode;
  if (m === "paper") return "";
  if (dacc.status !== "on" || !dacc.req) return "Link your Deriv account in Settings first.";
  if (m === "real" && dacc.info?.is_virtual) return "The linked account is a demo account. Choose Demo, or link your real account.";
  if (m === "demo" && !dacc.info?.is_virtual) return "The linked account is a real account. Choose Real, or link a demo account.";
  if (m === "real" && dt.confirm.trim().toUpperCase() !== "I ACCEPT THE RISK") return "Type I ACCEPT THE RISK to trade real money.";
  return "";
}

/* ---------- markets ---------- */
export function dsUniverse(type = fastCfg.ds.type) {
  const ok = s => s && s.open !== false;
  if (type === "digits") return symbols.filter(s => s.market === "synthetic_index" && VOL_RX.test(s.sym) && ok(s)).sort((a, b) => a.sym.localeCompare(b.sym, undefined, { numeric: true }));
  const sc = fastCfg.ds.scope; let l;
  if (sc === "watch") l = watch.map(x => symMap[x]).filter(ok);
  else if (sc === "fxc") l = symbols.filter(s => (s.market === "forex" || s.market === "commodities") && ok(s));
  else if (sc === "syn") l = symbols.filter(s => s.market === "synthetic_index" && ok(s));
  else l = symbols.filter(s => s.market === "synthetic_index" && VOL_RX.test(s.sym) && ok(s));
  return l.slice(0, 30);
}
/* ---------- digit statistics ---------- */
export function digStats(sym, win = fastCfg.ds.win) {
  const all = ds.dig[sym] || [], a = all.slice(-win), n = a.length; if (!n) return null;
  const even = a.filter(d => d % 2 === 0).length, ev = 100 * even / n, z = (even - n / 2) / Math.sqrt(n / 4);
  let st = 0; const par = all.length ? all[all.length - 1] % 2 : 0;
  for (let i = all.length - 1; i >= 0 && all[i] % 2 === par; i--) st++;
  return { sym, n, ev, od: 100 - ev, z, pick: ev >= 50 ? "even" : "odd", bias: Math.abs(ev - 50), streak: st, streakSide: par === 0 ? "even" : "odd", last: all.slice(-12) };
}
async function loadDigits(sym) { const d = await send({ ticks_history: sym, style: "ticks", count: 1000, end: "latest" }); ds.dig[sym] = (d.history?.prices || []).map(Number).map(q => lastDigit(sym, q)); }

/* ---------- scan ---------- */
export async function dsScan() {
  if (ds.busy || !symbols.length) return;
  ds.busy = true; emit("ds");
  const f = fastCfg.ds, uni = dsUniverse();
  try {
    if (f.type === "digits") {
      await pool(uni, 4, async s => { try { await loadDigits(s.sym); } catch (e) { /**/ } });
      ds.res = uni.map(s => digStats(s.sym)).filter(Boolean);
      if (f.live) uni.forEach(s => { if (!ds.watching.has(s.sym)) { ds.watching.add(s.sym); want(s.sym, "digits"); } });
    } else {
      const out = [];
      await pool(uni, 4, async s => { try { const [c1, c5, c15] = await fastData(s.sym); const x = fastSetup(s.sym, c1, c5, c15); out.push({ sym: s.sym, dir: x.dir || 0, ready: !!x.ready, score: x.score || 0, trigger: x.trigger || "", why: x.why || "" }); } catch (e) { /**/ } });
      ds.res = out.sort((a, b) => (b.ready - a.ready) || (b.score - a.score));
    }
    ds.at = Date.now();
  } finally { ds.busy = false; emit("ds"); }
}
export function stopLiveDigits() { ds.watching.forEach(s => unwant(s, "digits")); ds.watching.clear(); }
export function dsBest() {
  const f = fastCfg.ds;
  if (f.type === "digits") {
    const r = dsUniverse().map(s => digStats(s.sym)).filter(x => x && x.n >= Math.min(50, f.win)).sort((a, b) => b.bias - a.bias)[0];
    return r ? { sym: r.sym, side: r.pick, why: `${dsName(r.sym)}: ${r.pick} ${Math.max(r.ev, r.od).toFixed(0)}% of the last ${r.n} ticks` } : null;
  }
  const r = ds.res.find(x => x.ready);
  return r ? { sym: r.sym, side: r.dir > 0 ? "up" : "down", why: `${dsName(r.sym)}: ${r.dir > 0 ? "UP" : "DOWN"} · ${r.trigger} · score ${r.score}` } : null;
}

/* ---------- trades ---------- */
export function dtLog(msg, cls) {
  dt.feed.unshift({ t: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }), msg, cls });
  dt.feed = dt.feed.slice(0, 60); emit("dt");
}
const dtSave = () => { dt.trades = dt.trades.slice(-200); save("dtd_dt_trades", dt.trades); emit("dt"); };
function settle(t, pl, why) {
  if (t.status !== "open") return;
  t.status = "closed"; t.pl = +(+pl).toFixed(2); t.result = why; t.closedAt = Date.now();
  if (t.mode === "paper") { fastCfg.paper = r2((fastCfg.paper ?? 10000) + t.pl); saveFast(); unwant(t.sym, "dt"); }
  dtLog(`${dsName(t.sym)} ${t.side.toUpperCase()}: ${why} (${t.pl > 0 ? "+" : ""}${money(t.pl, t.cur)})`, t.pl > 0 ? "ok" : "bad");
  dt.lastClose = Date.now(); dtSave();
  if (cfg.soundHits) beep(t.pl > 0 ? 1320 : 440);
}
async function payoutFor(sym, ctype, stake, ticks) {
  const k = sym + ctype + ticks; if (ds.payout[k]) return stake * ds.payout[k];
  for (const f of ["symbol", "underlying_symbol"]) {
    try {
      const m = { proposal: 1, amount: stake, basis: "stake", contract_type: ctype, currency: "USD", duration: ticks, duration_unit: "t" }; m[f] = sym;
      const r = await Promise.race([send(m), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000))]);
      const pay = +r.proposal?.payout; if (pay > 0) { ds.payout[k] = pay / stake; return pay; }
    } catch (e) { /* try the other field name */ }
  }
  return stake * 1.95;
}
export const payoutRatio = (sym, side, ticks) => ds.payout[(sym || "") + (side === "even" ? "DIGITEVEN" : "DIGITODD") + Math.round(ticks || 1)] || 1.95;

export async function dtPlace(sym, side) {
  const f = fastCfg.ds, block = fastModeBlock();
  if (block) { toast(block, "sell"); dtLog(block, "bad"); return null; }
  if (!sym || !symMap[sym]) { toast("Pick a market first: scan, then tap Load.", "sell"); return null; }
  const stake = +f.stake; if (!(stake > 0)) { toast("Set a stake.", "sell"); return null; }
  const mode = fastCfg.mode, cur = mode === "paper" ? "USD" : dacc.cur || "USD";
  const t = { id: "d" + Date.now() + Math.random().toString(36).slice(2, 5), type: f.type, sym, side, stake, mode, cur, created: Date.now(), status: "open", pl: 0, result: "" };
  if (f.type === "digits") {
    t.ticks = Math.max(1, Math.min(10, Math.round(+f.ticks || 1)));
    const ctype = side === "even" ? "DIGITEVEN" : "DIGITODD";
    if (mode === "paper") { t.payout = +(await payoutFor(sym, ctype, stake, t.ticks)).toFixed(2); t.left = t.ticks; want(sym, "dt"); }
    else {
      try {
        const m = { proposal: 1, amount: stake, basis: "stake", contract_type: ctype, currency: cur, duration: t.ticks, duration_unit: "t" }; m[dacc.symField || "symbol"] = sym;
        const p = await dacc.req(m), pr = p.proposal, bb = await dacc.req({ buy: pr.id, price: +pr.ask_price || stake });
        t.cid = bb.buy.contract_id; t.payout = +pr.payout || +bb.buy.payout || 0;
        dacc.req({ proposal_open_contract: 1, contract_id: t.cid, subscribe: 1 }).catch(() => {}); t.sub = true;
      } catch (e) { dtLog(`${dsName(sym)}: order rejected (${e.message})`, "bad"); toast(`Deriv rejected the trade: ${e.message}`, "sell"); return null; }
    }
    dtLog(`${mode === "paper" ? "Paper" : "Bought"} ${side.toUpperCase()} on ${dsName(sym)} · stake ${money(stake, cur)} · ${t.ticks} tick${t.ticks > 1 ? "s" : ""} · payout ${money(t.payout, cur)}`);
  } else {
    const tp = +f.tp, sl = Math.min(+f.sl, stake), mults = await getMults(sym);
    const mult = +f.mult && mults.includes(+f.mult) ? +f.mult : mults[0];
    Object.assign(t, { mult, tp, sl });
    const px = await livePrice(sym); if (!px) { dtLog(`${dsName(sym)}: no price yet`, "bad"); return null; }
    t.entry = px;
    if (mode === "paper") want(sym, "dt");
    else {
      try {
        const m = { proposal: 1, amount: stake, basis: "stake", contract_type: side === "up" ? "MULTUP" : "MULTDOWN", currency: cur, multiplier: mult, limit_order: { take_profit: tp, stop_loss: sl } }; m[dacc.symField || "symbol"] = sym;
        const p = await dacc.req(m), pr = p.proposal, bb = await dacc.req({ buy: pr.id, price: +pr.ask_price || stake });
        t.cid = bb.buy.contract_id; dacc.req({ proposal_open_contract: 1, contract_id: t.cid, subscribe: 1 }).catch(() => {}); t.sub = true;
      } catch (e) { dtLog(`${dsName(sym)}: order rejected (${e.message})`, "bad"); toast(`Deriv rejected the trade: ${e.message}`, "sell"); return null; }
    }
    dtLog(`${mode === "paper" ? "Paper" : "Opened"} ${side.toUpperCase()} ${dsName(sym)} · stake ${money(stake, cur)} × ${mult} · take profit +${money(tp, cur)} · stop loss −${money(sl, cur)}`);
  }
  dt.trades.push(t); dtSave(); if (cfg.soundSignal) beep(880);
  return t;
}
export async function dtClose(t) {
  if (t.status !== "open") return;
  if (t.type === "digits") { toast("Digit trades settle on their own within a few ticks."); return; }
  if (t.mode === "paper") { settle(t, t.pl, "Closed by you"); return; }
  try { const r = await dacc.req({ sell: t.cid, price: 0 }); const sold = +r.sell?.sold_for; settle(t, isFinite(sold) ? sold - t.stake : t.pl, "Closed by you"); }
  catch (e) { toast("Couldn't close: " + e.message, "sell"); }
}

/* ---------- auto session ---------- */
export function sessionStats() {
  let pl = 0, n = 0, w = 0, l = 0, open = 0;
  for (const t of dt.trades) { if (!dt.startedAt || t.created < dt.startedAt) continue; n++; if (t.status === "open") { open++; pl += t.pl || 0; } else { pl += t.pl; if (t.pl > 0) w++; else if (t.pl < 0) l++; } }
  return { pl, n, w, l, open };
}
export function dtStart() {
  const f = fastCfg.ds, block = fastModeBlock();
  if (block) { toast(block, "sell"); return; }
  if (!(f.target > 0 && f.maxLoss > 0 && f.stake > 0)) { toast("Set the stake, profit target and loss limit first.", "sell"); return; }
  if (!f.follow && !f.sym) { toast("Load a market from the scanner first, or turn on “Follow the scanner”.", "sell"); return; }
  Object.assign(dt, { running: true, startedAt: Date.now(), lastClose: 0, lastWhy: "" });
  dtLog(`Auto started (${fastCfg.mode}): stake ${money(f.stake, dtCur())}, target +${money(f.target, dtCur())}, stop at −${money(f.maxLoss, dtCur())}, at most ${f.maxTrades} trades.`, "ok");
  try { navigator.wakeLock?.request("screen").then(w => (dt.wake = w)).catch(() => {}); } catch (e) { /**/ }
  if (f.type === "digits" && !ds.res.length) dsScan();
  clearInterval(dt.timer); dt.timer = setInterval(dtTick, 1000); emit("dt");
}
export function dtStop(why, cls) {
  if (!dt.running) return;
  dt.running = false; clearInterval(dt.timer); try { dt.wake?.release(); } catch (e) { /**/ }
  dtLog(why, cls || ""); toast("Auto: " + why); emit("dt");
}
async function dtTick() {
  if (!dt.running || dt.busy) return;
  const f = fastCfg.ds, s = sessionStats(), cur = dtCur();
  if (s.open) return;
  if (s.pl >= f.target) { dtStop(`Profit target reached: +${money(s.pl, cur)} after ${s.n} trades.`, "ok"); return; }
  if (s.pl <= -f.maxLoss) { dtStop(`Loss limit reached: ${money(s.pl, cur)}. Stopped to protect the account.`, "bad"); return; }
  if (s.n >= f.maxTrades) { dtStop(`Reached ${f.maxTrades} trades (P/L ${s.pl >= 0 ? "+" : ""}${money(s.pl, cur)}).`); return; }
  if (s.pl - Math.min(f.stake, f.type === "mult" ? f.sl : f.stake) < -f.maxLoss - 1e-9) { dtStop("Another loss would pass the loss limit. Stopped.", "bad"); return; }
  if (Date.now() - dt.lastClose < f.pause * 1000) return;
  dt.busy = true;
  try {
    let sym = f.sym, side = f.side;
    if (f.follow) {
      if (f.type === "mult" && Date.now() - ds.at > 120e3) await dsScan();
      const b = dsBest();
      if (!b) { if (dt.lastWhy !== "none") { dt.lastWhy = "none"; dtLog("No market has a pick right now. Waiting…"); } return; }
      if (dt.lastWhy !== b.why) { dt.lastWhy = b.why; dtLog("Scanner pick: " + b.why); }
      sym = b.sym; side = b.side;
    }
    await dtPlace(sym, side);
  } finally { dt.busy = false; }
}

/* ---------- start-up ---------- */
export function initFast() {
  fastCfg = Object.assign({ mode: "paper", paper: 10000 }, load("dtd_fastcfg", {}));
  fastCfg.ds = Object.assign({ type: "digits", win: 100, scope: "vol", live: true, sym: "", side: "even", stake: 1, ticks: 1, mult: 0, tp: 2, sl: 2, target: 5, maxLoss: 5, maxTrades: 30, pause: 2, follow: true }, fastCfg.ds || {});
  dt.trades = load("dtd_dt_trades", []);
  dt.trades.forEach(t => { if (t.status === "open" && t.mode === "paper") { t.status = "closed"; t.result = "Cancelled (app was closed)"; t.pl = 0; } });
  onTick((sym, q) => {
    if (ds.dig[sym] && ds.watching.has(sym)) {
      ds.dig[sym].push(lastDigit(sym, q)); if (ds.dig[sym].length > 1000) ds.dig[sym].shift();
      if (fastCfg.ds.type === "digits") { ds.res = dsUniverse().map(s => digStats(s.sym)).filter(Boolean); emit("ds"); }
    }
    for (const t of dt.trades) {
      if (t.status !== "open" || t.mode !== "paper" || t.sym !== sym) continue;
      if (t.type === "digits") {
        t.left--; if (t.left <= 0) { const d = lastDigit(sym, q), win = (d % 2 === 0) === (t.side === "even"); settle(t, win ? +(t.payout - t.stake).toFixed(2) : -t.stake, `${win ? "Won" : "Lost"} · last digit ${d}`); }
      } else {
        const p = t.stake * t.mult * (t.side === "up" ? 1 : -1) * (q - t.entry) / t.entry; t.pl = +p.toFixed(2);
        if (p >= t.tp) settle(t, t.tp, "Take profit hit"); else if (p <= -Math.min(t.sl, t.stake)) settle(t, -Math.min(t.sl, t.stake), "Stop loss hit"); else emit("dt");
      }
    }
  });
  onContract(p => {
    const t = dt.trades.find(x => x.cid && x.cid == p.contract_id); if (!t || t.status !== "open") return;
    t.pl = +(+p.profit || 0).toFixed(2);
    if (p.is_sold || (p.status && p.status !== "open")) {
      const ex = p.exit_tick_display_value ?? p.exit_tick, d = ex != null && t.type === "digits" ? String(ex).slice(-1) : null;
      settle(t, +p.profit || 0, t.type === "digits" ? `${+p.profit > 0 ? "Won" : "Lost"}${d != null ? ` · last digit ${d}` : ""}` : (+p.profit > 0 ? "Closed in profit" : "Closed"));
    } else emit("dt");
  });
  setInterval(() => {
    if (!dacc.req) return;
    for (const t of dt.trades) if (t.status === "open" && t.mode !== "paper" && t.cid && !t.sub) { t.sub = true; dacc.req({ proposal_open_contract: 1, contract_id: t.cid, subscribe: 1 }).catch(() => { t.sub = false; }); }
  }, 10000);
}

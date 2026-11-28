/* Strategy, scanner, signals and market overview — the logic of the original Trade Desk, without the DOM */
import { IND, PAT, TF, RULES, applies, DEFAULT_STRAT } from "./ind.js";
import { last, sign, fmt, pool, beep } from "./util.js";
import { load, save, cfg, emit, toast, sync } from "./store.js";
import { send, symbols, symMap, live, getC, getTicks, closedView, livePrice, want, unwant, onTick, onConnected, isOnline, askClaude, dpOf } from "./deriv.js";

export const fp = (sym, x) => fmt(x, dpOf(sym));

/* =================== strategy =================== */
export let strat = structuredClone(DEFAULT_STRAT);
export function commit() { save("dtd_strategy_v3", strat); rescoreAll(); emit("strat"); }
export function setStrategy(s) {
  if (!s || !Array.isArray(s.rules)) throw new Error("no rules");
  strat = {
    minScore: isFinite(+s.minScore) ? +s.minScore : 70,
    rules: s.rules.filter(r => RULES[r.type]).map(r => ({ type: r.type, tf: TF[r.tf] ? r.tf : "15m", must: !!r.must, only: ["all", "fxc", "syn"].includes(r.only) ? r.only : (RULES[r.type].only || "all"), p: { ...RULES[r.type].p, ...(r.p || {}) } })),
  };
  commit();
}
export function resetStrategy() { strat = structuredClone(DEFAULT_STRAT); commit(); }
export function addRule() { strat.rules.push({ type: "fvg", tf: "15m", must: false, only: "all", p: { ...RULES.fvg.p } }); commit(); }
export const emaRule = () => strat.rules.find(x => x.type === "ema_system");

const RULE_DOC = Object.entries(RULES).map(([k, v]) => `- ${k} (${v.group}): ${v.name}.${v.src === "ticks" ? " Uses ticks; tf ignored." : ""} params ${JSON.stringify(v.p)}. ${v.desc(v.p)}`).join("\n");
export async function buildStrategyFromText(text) {
  if (!cfg.apiKey) {
    const s = localParse(text);
    if (!s.rules.length) throw new Error("The built-in reader found nothing it knows. Add rules by hand, or add a Claude API key in Settings.");
    setStrategy(s); return `Built ${s.rules.length} rules with the built-in reader. Check the timeframes and MUST flags.`;
  }
  const t = await askClaude(`Convert this trading strategy into a checklist for a market scanner. Rule types (each written for BUY; SELL is mirrored automatically):\n${RULE_DOC}\nTimeframes: ${Object.keys(TF).join(", ")}. Each rule has "only": "all" | "fxc" (forex, metals, energies) | "syn" (synthetics). A rule type may be used several times with different params/timeframes.\nReturn ONLY JSON: {"minScore":0-100,"rules":[{"type","tf","must","only","p":{}}],"notes":"parts that can't be expressed"}. Mark core conditions must:true. Stops and targets are handled separately by ATR settings, so don't add rules for them.\n\nStrategy:\n${text}`);
  const s = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  setStrategy(s);
  return `Claude built ${strat.rules.length} rules.` + (s.notes ? " " + s.notes : "");
}
function localParse(t) {
  t = t.toLowerCase();
  const rules = [], add = r => { if (!rules.some(x => x.type === r.type && x.tf === r.tf && JSON.stringify(x.p) === JSON.stringify(r.p))) rules.push({ only: "all", ...r, p: { ...RULES[r.type].p, ...r.p } }); };
  const tfOf = s => { const m = s.match(/\b(1m|5m|15m|30m|1h|4h|1d|daily|hourly|h4|h1|m15|m5|m30)\b/); if (!m) return null; return { daily: "1d", hourly: "1h", h4: "4h", h1: "1h", m15: "15m", m5: "5m", m30: "30m" }[m[1]] || m[1]; };
  let cur = "15m";
  if (/ema\s*20/.test(t) && /\b50\b/.test(t) && /\b200\b/.test(t)) {
    add({ type: "ema_system", tf: tfOf(t) && tfOf(t) !== "5m" ? tfOf(t) : "15m", must: true, p: {} });
    if (/5\s*-?\s*min|\b5m\b|m5/.test(t)) add({ type: "trend_ema", tf: "5m", must: true, p: { fast: 20, slow: 50 } });
    return { minScore: 100, rules };
  }
  for (const s of t.split(/[.;\n]+/)) {
    const tf = tfOf(s); if (tf) cur = tf;
    const pairs = [...s.matchAll(/ema\s*(\d+)\s*(?:and|\/|&|,|vs\.?|over|above|below)\s*(?:ema\s*)?(\d+)/g)];
    for (const m of pairs) { const a = +m[1], b = +m[2], f = Math.min(a, b), sl = Math.max(a, b); add({ type: "trend_ema", tf: sl >= 100 && !tf ? "1h" : cur, must: true, p: { fast: f, slow: sl } }); if (/cross/.test(s)) add({ type: "ema_cross", tf: cur, must: false, p: { fast: f, slow: sl, within: 10 } }); }
    if (!pairs.length && /cross/.test(s) && /ema/.test(s)) add({ type: "ema_cross", tf: cur, must: false, p: { fast: 9, slow: 21, within: 10 } });
    if (/rsi/.test(s)) { const m = s.match(/rsi\s*(\d+)?[^\d]*(below|under|less than)\s*(\d+)/); if (m) add({ type: "rsi_dip", tf: cur, must: false, p: { period: +(m[1] || 14), level: +m[3] } }); else { const a = s.match(/rsi\s*(\d+)?[^\d]*(above|over)\s*(\d+)/); add({ type: "rsi_mom", tf: cur, must: false, p: { period: a ? +(a[1] || 14) : 14, level: a ? +a[3] : 50 } }); } }
    if (/macd/.test(s)) add(/macd[^.]*cross/.test(s) ? { type: "macd_cross", tf: cur, must: false, p: { within: 3 } } : { type: "macd_hist", tf: cur, must: false, p: {} });
    const hasB = /\bbos\b|break of structure/.test(s), hasC = /choch|change of character/.test(s);
    if (hasB && hasC) add({ type: "smc_break", tf: cur, must: true, p: {} }); else if (hasB) add({ type: "bos", tf: cur, must: true, p: {} }); else if (hasC) add({ type: "choch", tf: cur, must: true, p: {} });
    if (/sweep|liquidity grab|stop hunt/.test(s)) add({ type: "sweep", tf: cur, must: false, p: {} });
    if (/fvg|fair value|imbalance/.test(s)) add({ type: "fvg", tf: cur, must: false, p: {} });
    if (/retest/.test(s)) add({ type: "retest", tf: cur, must: false, p: {} });
    if (/support|resistance/.test(s)) add({ type: "sr_zone", tf: cur, must: false, p: {} });
    if (/engulf|pin bar|hammer|candlestick|reversal candle/.test(s)) add({ type: "rev_any", tf: cur, must: false, p: {} });
    if (/adx/.test(s)) add({ type: "adx", tf: cur, must: false, p: {} });
    if (/tick volume|volume/.test(s)) add({ type: "tick_vol", tf: cur, must: false, only: "fxc", p: {} });
    if (/order ?flow|delta/.test(s)) add({ type: "tick_delta", tf: cur, must: false, only: "fxc", p: {} });
  }
  return { minScore: 70, rules };
}

/* =================== signal settings and filters =================== */
export let sigCfg = {};
export const SESS_LABELS = ["Asian (00–07 UTC)", "London (07–12 UTC)", "London + New York (12–16 UTC)", "New York (16–21 UTC)", "Late (21–24 UTC)"];
export const sessionOf = h => h < 7 ? SESS_LABELS[0] : h < 12 ? SESS_LABELS[1] : h < 16 ? SESS_LABELS[2] : h < 21 ? SESS_LABELS[3] : SESS_LABELS[4];
export function saveSigCfg() { save("dtd_sigcfg", sigCfg); emit("sigcfg"); }
export function sigBlocked(sym, dir) {
  const h = new Date().getUTCHours(), g = symMap[sym]?.mname || symMap[sym]?.market || "";
  if ((sigCfg.sides === "buy" && dir < 0) || (sigCfg.sides === "sell" && dir > 0)) return "side";
  if ((sigCfg.skipSess || []).includes(sessionOf(h))) return "session";
  if ((sigCfg.skipGroups || []).includes(g)) return "group";
  if ((sigCfg.skipSyms || []).includes(sym)) return "market";
  return "";
}

/* =================== signals =================== */
export let signals = [];
/* Shared signal book: the lead device (auto-scan lease) writes it, other admin devices follow it. */
export function replaceSignals(list) {
  if (!Array.isArray(list)) return;
  const keep = new Map(signals.map(s => [s.id, s]));
  signals = list.map(s => { const old = keep.get(s.id); if (old && old.last != null) s.last = old.last; return s; });
  for (const s of signals) if (s.status !== "closed") want(s.sym, "signal");
  emit("signals");
}
export async function leaderStart() { backfilled = false; await backfillSignals(); checkTrendExits(); }
export function saveSignals() { if (signals.length > 300) signals = signals.slice(-300); save("dtd_signals", signals); emit("signals"); }
export const riskOf = s => Math.abs(s.entry - s.sl0);
export const floatR = s => s.status === "pending" ? 0 : s.dir * (s.last - s.entry) / riskOf(s);
export function buildLevels(c, dir, mkt, cf) {
  const atr = last(IND.atr(c.high, c.low, c.close, 14)); if (!isFinite(atr) || atr <= 0) return null;
  const n = c.close.length;
  const zone = IND.fvgs(c, 0.1).filter(g => g.dir === dir && !g.filled && n - 1 - g.i <= 60 && (dir > 0 ? g.bot < mkt : g.top > mkt)).pop() || null;
  let entry = mkt, pend = false;
  if (cf.entryMode === "fvg" && zone) { const mid = (zone.top + zone.bot) / 2; if (dir > 0 ? mid < mkt : mid > mkt) { entry = mid; pend = true; } }
  let sl = null, how = "ATR × " + cf.slAtr;
  if (cf.slMode === "smc") {
    const cands = []; const sw = IND.sweeps(c, 3).filter(s => s.dir === dir && n - 1 - s.t <= 40); if (sw.length) cands.push({ v: last(sw).ext, w: "sweep" });
    if (zone) cands.push({ v: dir > 0 ? zone.bot : zone.top, w: "FVG edge" });
    const { H, L } = IND.swings(c, 3); const s = (dir > 0 ? L : H).slice().reverse().find(q => dir > 0 ? q.v < entry : q.v > entry); if (s) cands.push({ v: s.v, w: "swing" });
    const ok = cands.filter(q => dir > 0 ? q.v < entry : q.v > entry).sort((a, b) => dir > 0 ? b.v - a.v : a.v - b.v)[0];
    if (ok) { sl = ok.v - dir * cf.slBuf * atr; how = ok.w + " + " + cf.slBuf + " ATR"; }
  }
  let risk = sl == null ? cf.slAtr * atr : Math.abs(entry - sl);
  if (risk > cf.slMax * atr) { risk = cf.slAtr * atr; how = "ATR × " + cf.slAtr + " (level too far)"; }
  if (risk < 0.5 * atr) { risk = 0.5 * atr; how += ", min 0.5 ATR"; }
  sl = entry - dir * risk;
  const ks = [cf.tp1, cf.tp2, cf.tp3].map(Number).sort((a, b) => a - b);
  return { entry, pend, zone, sl, tps: ks.map(k => entry + dir * k * atr), rs: ks.map(k => +(k * atr / risk).toFixed(2)), ks, atr, how };
}
async function createSignals() {
  const now = Date.now(), made = [];
  for (const r of Object.values(results)) {
    if (r.signal !== "buy" && r.signal !== "sell") continue;
    const dir = r.signal === "buy" ? 1 : -1, sym = r.s.sym;
    if (sigBlocked(sym, dir)) continue;
    if (signals.some(x => x.sym === sym && x.status !== "closed")) continue;
    if (signals.some(x => x.sym === sym && x.dir === dir && now - x.created < sigCfg.cool * 60000)) continue;
    const prim = strat.rules.find(x => x.type === "ema_system" && applies(x, r.s.market)) || strat.rules.find(x => x.must && RULES[x.type].src !== "ticks" && applies(x, r.s.market));
    const tfs = Object.keys(r.data || {}).filter(k => TF[k]).sort((a, b) => TF[a] - TF[b]);
    let tf = prim && r.data[prim.tf] ? prim.tf : tfs[0], c = tf ? r.data[tf] : null;
    const setup = ((dir > 0 ? r.buy : r.sell).find(x => x.pass && x.name === RULES.ema_system.name) || {}).info || "";
    try { if (!c || c.close.length < 40) { tf = "15m"; c = closedView(await getC(sym, tf)); } } catch (e) { continue; }
    const mkt = (await livePrice(sym)) ?? last(c.close);
    const L = buildLevels(c, dir, mkt, sigCfg); if (!L) continue;
    const sysP = { ...RULES.ema_system.p, ...(emaRule()?.p || {}) }, sys = RULES.ema_system.eval(c, sysP), kind = sys && (dir > 0 ? sys.buy : sys.sell) ? sys.kind : null;
    const e200now = last(IND.ema(c.close, +sysP.long || 200)); let counter = false;
    if (kind === "early" && isFinite(e200now) && dir * (e200now - L.entry) > 0.5 * L.atr) {
      counter = true; const st = [0, sigCfg.tp2 - sigCfg.tp1, sigCfg.tp3 - sigCfg.tp1];
      L.tps = st.map(k => e200now + dir * k * L.atr); L.rs = L.tps.map(t => +(Math.abs(t - L.entry) / Math.abs(L.entry - L.sl)).toFixed(2));
    }
    const sig = {
      id: sym + "-" + now, sym, name: r.s.name, market: r.s.market, dir, tf, created: now, entry: L.entry, sl0: L.sl, sl: L.sl, tps: L.tps, rs: L.rs, ks: L.ks, atr: L.atr, how: L.how,
      zone: L.zone ? { top: L.zone.top, bot: L.zone.bot } : null, hit: [false, false, false], status: L.pend ? "pending" : "active", reason: "", result: null, last: mkt, setup, kind: kind || "",
      hourUTC: new Date(now).getUTCHours(), vol: ana[sym] ? +ana[sym].vol.toFixed(2) : null, d200: isFinite(e200now) ? +(dir * (L.entry - e200now) / L.atr).toFixed(2) : null, mfe: 0, mae: 0,
      exit: sigCfg.exitMode, counter, target200: counter ? e200now : null, cross200: false, seen200: !counter && isFinite(e200now) && dir * (mkt - e200now) > 0, score: dir > 0 ? r.buyPct : r.sellPct, fresh: true,
    };
    signals.push(sig); made.push(sig); want(sym, "signal");
  }
  if (made.length) {
    saveSignals();
    if (made.length > 3) toast(`${made.length} new signals: ${made.map(x => (x.dir > 0 ? "Buy " : "Sell ") + x.name).join(", ")}`);
    else made.forEach(s => toast(`${s.dir > 0 ? "BUY" : "SELL"} ${s.name} · entry ${fp(s.sym, s.entry)}${s.status === "pending" ? " (limit)" : ""}`, s.dir > 0 ? "buy" : "sell"));
    if (cfg.soundSignal) beep(880);
  }
}
/* advance a signal with a bar (hi/lo) or a tick (hi=lo); the stop is checked first, the cautious assumption */
function step(sig, hi, lo, t, quiet) {
  const d = sig.dir;
  if (sig.status === "pending") {
    if (d > 0 ? hi >= sig.tps[0] : lo <= sig.tps[0]) { closeSig(sig, "Missed: ran to TP1 before the limit filled", 0, t, true); return true; }
    if (d > 0 ? lo <= sig.entry : hi >= sig.entry) { sig.status = "active"; sig.filledAt = t; if (!quiet) toast(`${sig.name}: limit order filled`); } else return false;
  }
  if (sig.status !== "active") return false;
  let ch = false;
  { const rk = riskOf(sig); if (rk > 0) { sig.mfe = Math.max(sig.mfe || 0, d * ((d > 0 ? hi : lo) - sig.entry) / rk); sig.mae = Math.min(sig.mae || 0, d * ((d > 0 ? lo : hi) - sig.entry) / rk); } }
  if (d > 0 ? lo <= sig.sl : hi >= sig.sl) {
    const R = d * (sig.sl - sig.entry) / riskOf(sig);
    closeSig(sig, R > 0.001 ? "Stopped in profit (trailed)" : Math.abs(R) <= 0.001 ? "Breakeven after TP1" : "Stop loss hit", R, t, quiet); return true;
  }
  for (let i = 0; i < 3; i++) if (!sig.hit[i] && (d > 0 ? hi >= sig.tps[i] : lo <= sig.tps[i])) {
    sig.hit[i] = true; ch = true; if (!quiet) toast(`${sig.name}: TP${i + 1} hit`, "buy");
    if (i === 0 && sigCfg.manage !== "none") sig.sl = sig.entry;
    if (i === 1 && sigCfg.manage === "trail") sig.sl = sig.tps[0];
    if (i === 2 && sigCfg.manage === "trail" && sig.exit === "trend") sig.sl = sig.tps[1];
  }
  if (sig.hit[2] && sig.exit !== "trend") { closeSig(sig, "TP3 hit", sig.rs[2], t, quiet); return true; }
  if (ch && cfg.soundHits && !quiet) beep(1175);
  return ch;
}
export function closeSig(sig, reason, R, t, quiet) {
  sig.status = "closed"; sig.reason = reason; sig.result = +(+R).toFixed(2); sig.closedAt = t || Date.now();
  if (!quiet) { toast(`${sig.name}: ${reason}`, R > 0 ? "buy" : R < 0 ? "sell" : ""); if (cfg.soundHits) beep(R > 0 ? 1320 : 440); }
  if (!signals.some(x => x.sym === sig.sym && x.status !== "closed")) unwant(sig.sym, "signal");
}
export function removeSignal(s) { signals = signals.filter(x => x !== s); saveSignals(); }
export function clearClosed() { signals = signals.filter(x => x.status !== "closed"); saveSignals(); }
export function sigStats() {
  const cl = signals.filter(x => x.status === "closed" && !/^Missed|^Cancelled/.test(x.reason));
  const w = cl.filter(x => x.result > 0).length, l = cl.filter(x => x.result < 0).length;
  return { cl, w, l, net: cl.reduce((a, x) => a + x.result, 0), open: signals.filter(x => x.status !== "closed") };
}
export function sigText(s) {
  return `${s.dir > 0 ? "BUY" : "SELL"} ${s.name}${s.status === "pending" ? " (limit)" : ""}\nEntry: ${fp(s.sym, s.entry)}\nSL: ${fp(s.sym, s.sl0)}\nTP1: ${fp(s.sym, s.tps[0])}\nTP2: ${fp(s.sym, s.tps[1])}\nTP3: ${fp(s.sym, s.tps[2])}${s.exit === "trend" ? "\nExit: hold until the trend changes" : ""}${s.setup ? "\nSetup: " + s.setup : ""}\nTimeframe ${s.tf} · ${new Date(s.created).toLocaleString()}`;
}
let backfilled = false;
async function backfillSignals() {
  if (!backfilled) {
    backfilled = true;
    for (const sig of signals.filter(x => x.status !== "closed")) {
      try {
        const d = await send({ ticks_history: sig.sym, style: "candles", granularity: 60, start: Math.floor(sig.created / 1000), end: "latest", count: 5000 });
        for (const k of (d.candles || d.history?.candles || []).filter(k => k.epoch * 1000 >= sig.created)) { sig.last = +k.close; step(sig, +k.high, +k.low, k.epoch * 1000, true); if (sig.status === "closed") break; }
      } catch (e) { /* keep it open */ }
    }
    saveSignals();
  }
  signals.filter(x => x.status !== "closed").forEach(x => want(x.sym, "signal"));
}
/* trend exits: EMA 20/50 flips, or a close back across EMA 200 once price has been on the right side */
let trendBusy = false;
export async function checkTrendExits() {
  if (trendBusy || !isOnline()) return; trendBusy = true;
  try {
    for (const sig of signals.filter(x => x.status === "active" && (x.exit === "trend" || (x.counter && !x.cross200)))) {
      let c; try { c = closedView(await getC(sig.sym, sig.tf, 30000)); } catch (e) { continue; }
      const cl = c.close, n = cl.length; if (n < 210) continue;
      const e20 = last(IND.ema(cl, 20)), e50 = last(IND.ema(cl, 50)), e200 = last(IND.ema(cl, 200)), x = cl[n - 1], d = sig.dir;
      let why = "";
      if (sig.counter && !sig.cross200) {
        const E = IND.ema(cl, 200), atr = last(IND.atr(c.high, c.low, cl, 14)) || sig.atr, eng = PAT.engulf(c), opp = d < 0 ? eng.buy : eng.sell;
        const near = [n - 1, n - 2, n - 3].some(j => d < 0 ? c.low[j] <= E[j] + 0.25 * atr : c.high[j] >= E[j] - 0.25 * atr);
        const twoBeyond = d * (cl[n - 1] - E[n - 1]) > 0 && d * (cl[n - 2] - E[n - 2]) > 0;
        if (opp && near) why = `${d < 0 ? "Bullish" : "Bearish"} engulfing at EMA 200: reversal`;
        else if (twoBeyond) { sig.cross200 = true; sig.seen200 = true; toast(`${sig.name}: broke EMA 200, holding the trade`, d > 0 ? "buy" : "sell"); }
      } else if (d * (x - e200) > 0) sig.seen200 = true;
      if (!why && sig.exit === "trend" && d * (e20 - e50) < 0) why = `Trend changed: EMA 20 crossed ${d > 0 ? "below" : "above"} EMA 50`;
      else if (!why && sig.exit === "trend" && sig.seen200 && d * (x - e200) < 0) why = `Trend exit: closed back ${d > 0 ? "below" : "above"} EMA 200`;
      if (why && sig.status === "active") { sig.last = live[sig.sym] ?? x; closeSig(sig, why, floatR(sig)); }
    }
    saveSignals();
  } finally { trendBusy = false; }
}

/* =================== scanner =================== */
export let results = {};
export let marketSel = null;
export const scanState = { running: false, done: 0, total: 0, at: 0 };
export function setMarket(k, on) { marketSel[k] = on; save("dtd_markets", marketSel); emit("scan"); }
export const marketGroups = () => [...new Map(symbols.map(s => [s.market, s.mname])).entries()];
export const scanTargets = () => symbols.filter(s => marketSel && marketSel[s.market] && (!cfg.openOnly || s.open));
function ensureMarkets() { if (!marketSel && symbols.length) marketSel = Object.fromEntries(marketGroups().map(([k]) => [k, ["forex", "commodities", "synthetic_index"].includes(k)])); }
export async function scan() {
  if (scanState.running || !symbols.length) return;
  ensureMarkets();
  const list = scanTargets();
  Object.assign(scanState, { running: true, done: 0, total: list.length }); emit("scan");
  await pool(list, 4, async s => {
    try {
      const data = {}, mine = strat.rules.filter(r => applies(r, s.market));
      for (const tf of new Set(mine.filter(r => RULES[r.type].src !== "ticks").map(r => r.tf))) data[tf] = closedView(await getC(s.sym, tf, 20000));
      if (mine.some(r => RULES[r.type].src === "ticks")) data.ticks = await getTicks(s.sym);
      results[s.sym] = { s, data, err: null };
    } catch (e) { results[s.sym] = { s, data: null, err: e.message }; }
    score(results[s.sym]); scanState.done++; if (scanState.done % 4 === 0) emit("scan");
  });
  scanState.running = false; scanState.at = Date.now(); emit("scan");
  if (sync.leader) { await checkTrendExits(); await createSignals(); }
  else if (Object.values(results).some(r => r.signal === "buy" || r.signal === "sell")) toast("Scan done. New signals are created by the device running auto-scan.");
}
function evalRules(r) {
  const out = { buy: [], sell: [] };
  for (const rule of strat.rules) {
    const def = RULES[rule.type];
    if (!applies(rule, r.s.market)) { const tip = `${def.name}: not used for this market`; out.buy.push({ na: true, pass: null, must: rule.must, tip }); out.sell.push({ na: true, pass: null, must: rule.must, tip }); continue; }
    const c = def.src === "ticks" ? r.data.ticks : r.data[rule.tf]; let o = null;
    if (c && (c.close || c.prices) && (c.close || c.prices).length) { try { o = def.eval(c, { ...def.p, ...rule.p }); } catch (e) { o = null; } }
    const tf = def.src === "ticks" ? "ticks" : rule.tf, tip = `${def.name} (${tf}) — ${o ? o.info : "not enough data"}`;
    out.buy.push({ pass: o ? o.buy : null, must: rule.must, tip, name: def.name, tf, info: o?.info });
    out.sell.push({ pass: o ? o.sell : null, must: rule.must, tip, name: def.name, tf, info: o?.info });
  }
  return out;
}
function score(r) {
  if (!r.data) { r.buy = []; r.sell = []; r.buyPct = r.sellPct = 0; r.signal = "err"; return; }
  const e = evalRules(r); r.buy = e.buy; r.sell = e.sell;
  const use = a => a.filter(x => !x.na), pc = a => use(a).length ? Math.round(100 * use(a).filter(x => x.pass).length / use(a).length) : 0;
  const ok = a => use(a).length && use(a).every(x => !x.must || x.pass) && pc(a) >= strat.minScore;
  r.buyPct = pc(r.buy); r.sellPct = pc(r.sell);
  const anyC = Object.entries(r.data).find(([k]) => k !== "ticks");
  r.price = live[r.s.sym] ?? (anyC ? last(anyC[1].close) : r.data.ticks ? last(r.data.ticks.prices) : NaN);
  r.signal = ok(r.buy) && !ok(r.sell) ? "buy" : ok(r.sell) && !ok(r.buy) ? "sell" : "none";
}
export function rescoreAll() {
  Object.values(results).forEach(r => { r.stale = !!r.data && strat.rules.some(x => applies(x, r.s.market) && (RULES[x.type].src === "ticks" ? !r.data.ticks : !r.data[x.tf])); score(r); });
  emit("scan");
}
let autoT = null;
export function setAutoScan(min) {
  cfg.autoScan = min; clearInterval(autoT);
  if (min > 0) autoT = setInterval(() => { if (sync.leader) scan(); }, min * 60000);
}

/* =================== market overview (dashboard) =================== */
const DEFAULT_WATCH = ["frxEURUSD", "frxGBPUSD", "frxUSDJPY", "frxXAUUSD", "R_75", "R_100", "1HZ100V", "BOOM1000", "CRASH1000", "cryBTCUSD"];
export let watch = [], ana = {};
export const dash = { at: 0, busy: false };
function tfBias(c) {
  const cl = c.close; if (cl.length < 60) return null;
  const e20 = last(IND.ema(cl, 20)), e50 = last(IND.ema(cl, 50)), e200 = last(IND.ema(cl, 200)), r = last(IND.rsi(cl, 14)), h = last(IND.macd(cl).hist), x = last(cl);
  const parts = { fast: sign(e20 - e50), main: isFinite(e200) ? sign(x - e200) : sign(x - e50), rsi: r > 55 ? 1 : r < 45 ? -1 : 0, macd: sign(h), price: sign(x - e20) };
  const sc = parts.fast + parts.main + parts.rsi + parts.macd + parts.price;
  return { score: sc, label: sc >= 2 ? "bull" : sc <= -2 ? "bear" : "neutral", rsi: r };
}
async function analyze(sym) {
  const a = await getC(sym, "15m", 60000), b = await getC(sym, "1h", 120000), c4 = await getC(sym, "4h", 300000); if (b.close.length < 30) return;
  const price = live[sym] ?? last(b.close), n = b.close.length, ref = b.close[Math.max(0, n - 25)];
  const atrA = IND.atr(b.high, b.low, b.close, 14), atr = last(atrA), av = atrA.slice(-100).filter(isFinite), mean = av.reduce((s, x) => s + x, 0) / av.length;
  const bias = { "15m": tfBias(a), "1h": tfBias(b), "4h": tfBias(c4) }, w = { "15m": 0.5, "1h": 1, "4h": 1.5 };
  let tot = 0, wt = 0; for (const k in bias) if (bias[k]) { tot += w[k] * bias[k].score; wt += w[k] * 5; }
  const p = wt ? Math.round(50 + 50 * tot / wt) : 50;
  ana[sym] = { sym, price, ref, atr, vol: atr / mean, bias, pct: p, overall: p >= 60 ? "bull" : p <= 40 ? "bear" : "neutral", spark: b.close.slice(-48) };
}
export async function refreshDash() {
  if (dash.busy || !symbols.length) return;
  dash.busy = true; emit("dash");
  const list = watch.filter(s => symMap[s]);
  list.forEach(s => want(s, "watch"));
  await pool(list, 3, analyze);
  dash.at = Date.now(); dash.busy = false; emit("dash");
}
export function setWatch(list) { watch.filter(s => !list.includes(s)).forEach(s => unwant(s, "watch")); watch = list; save("dtd_watch", watch); refreshDash(); }

/* =================== start-up =================== */
export function initEngine() {
  const s = load("dtd_strategy_v3"); strat = s && Array.isArray(s.rules) ? s : structuredClone(DEFAULT_STRAT);
  sigCfg = Object.assign({ skipSess: [], skipGroups: [], skipSyms: [], sides: "both", exitMode: "trend", entryMode: "market", slMode: "atr", slAtr: 1.5, slBuf: 0.25, slMax: 3, tp1: 1.5, tp2: 3, tp3: 4.5, manage: "trail", pendH: 4, expH: 24, cool: 60 }, load("dtd_sigcfg", {}));
  signals = load("dtd_signals", []);
  marketSel = load("dtd_markets", null);
  watch = load("dtd_watch", null) || DEFAULT_WATCH.slice();
  onTick((sym, q, t) => {
    if (!sync.leader) { let any = false; for (const sig of signals) if (sig.sym === sym && sig.status !== "closed") { sig.last = q; any = true; } if (any) emit("signals"); return; }
    let ch = false;
    for (const sig of signals) if (sig.sym === sym && (sig.status === "active" || sig.status === "pending")) { sig.last = q; if (step(sig, q, q, t)) ch = true; }
    if (ch) saveSignals(); else if (signals.some(x => x.sym === sym && x.status !== "closed")) emit("signals");
  });
  onConnected(async () => {
    ensureMarkets(); emit("symbols");
    if (sync.leader) { await backfillSignals(); checkTrendExits(); }
    if (!dash.at) refreshDash();
    if (!scanState.at && cfg.autoScan > 0 && sync.leader) setTimeout(() => scan(), 1500);
  });
  setAutoScan(cfg.autoScan);
  setInterval(() => { if (sync.leader) checkTrendExits(); }, 60000);
  setInterval(() => refreshDash(), 5 * 60000);
  setInterval(() => {
    if (!sync.leader) return;
    let ch = false; const now = Date.now();
    for (const s of signals) {
      if (s.status === "pending" && now - s.created > sigCfg.pendH * 3600000) { closeSig(s, "Cancelled: limit not filled in time", 0, now, true); ch = true; }
      else if (s.status === "active" && !s.hit[0] && now - s.created > sigCfg.expH * 3600000) { closeSig(s, "Expired before TP1", floatR(s), now); ch = true; }
    }
    if (ch) saveSignals();
  }, 30000);
}

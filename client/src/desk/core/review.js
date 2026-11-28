/* Review: breaks down closed signals, finds why losses happened, and suggests one-tap changes */
import { TF, RULES } from "./ind.js";
import { symbols, symMap, askClaude } from "./deriv.js";
import { load, save, cfg, emit, toast } from "./store.js";
import { signals, sigCfg, saveSigCfg, strat, commit, emaRule, SESS_LABELS, sessionOf } from "./engine.js";
import { dt } from "./fast.js";

export const KIND_LABEL = { cross: "Cross + confirmation", early: "Early (counter-trend)", break200: "EMA 200 break", pullback: "Pullback to EMA 20", swing: "Swing idea", unknown: "Other / older", digits: "Even / Odd", mult: "Multipliers" };

export function reviewRows(src, days) {
  const since = days ? Date.now() - days * 864e5 : 0;
  if (src === "fast") return dt.trades.filter(t => t.status === "closed" && t.created >= since && t.result && !/Cancelled/.test(t.result)).map(t => ({ name: symMap[t.sym]?.name || t.sym, sym: t.sym, group: symMap[t.sym]?.mname || "Other", dir: t.side === "even" || t.side === "up" ? 1 : -1, R: t.stake ? t.pl / t.stake : 0, money: t.pl, cur: t.cur, kind: t.type, hour: new Date(t.created).getUTCHours(), mfe: null, mae: null, held: ((t.closedAt || t.created) - t.created) / 60000, tfMin: 1, reason: t.result, vol: null, d200: null, created: t.created }));
  return signals.filter(s => s.status === "closed" && !/^Missed|^Cancelled/.test(s.reason) && s.created >= since).map(s => ({ name: s.name, sym: s.sym, group: symMap[s.sym]?.mname || s.market || "Other", dir: s.dir, R: +s.result || 0, kind: s.kind || (s.counter ? "early" : "unknown"), hour: s.hourUTC ?? new Date(s.created).getUTCHours(), mfe: s.mfe ?? null, mae: s.mae ?? null, held: ((s.closedAt || s.created) - s.created) / 60000, tfMin: (TF[s.tf] || 900) / 60, reason: s.reason, vol: s.vol ?? null, d200: s.d200 ?? null, created: s.created }));
}
export function rstats(rows) {
  const n = rows.length, w = rows.filter(r => r.R > 0.05), l = rows.filter(r => r.R < -0.05), sw = w.reduce((a, r) => a + r.R, 0), sl = l.reduce((a, r) => a + r.R, 0);
  return { n, w: w.length, l: l.length, wr: n ? 100 * w.length / n : 0, net: sw + sl, avgW: w.length ? sw / w.length : 0, avgL: l.length ? sl / l.length : 0, pf: sl ? sw / -sl : (sw > 0 ? Infinity : 0), exp: n ? (sw + sl) / n : 0, money: rows.some(r => r.money != null) ? rows.reduce((a, r) => a + (r.money || 0), 0) : null, cur: rows.find(r => r.cur)?.cur };
}
export function groupBy(rows, fn) {
  const m = new Map(); rows.forEach(r => { const k = fn(r); (m.get(k) || m.set(k, []).get(k)).push(r); });
  return [...m.entries()].map(([key, rs]) => ({ key, ...rstats(rs) })).sort((a, b) => b.n - a.n);
}
export function lossPatterns(rows) {
  const L = rows.filter(r => r.R < -0.05), out = []; if (!L.length) return out;
  const known = L.filter(r => r.mfe != null);
  const gave = known.filter(r => r.mfe >= 1), never = known.filter(r => r.mfe < 0.3), quick = L.filter(r => r.held <= 2 * r.tfMin), hv = L.filter(r => r.vol != null && r.vol > 1.4), ctr = L.filter(r => r.kind === "early");
  const pc = (a, b) => b.length ? Math.round(100 * a.length / b.length) : 0;
  if (known.length && gave.length) out.push({ key: "gave", share: pc(gave, known), title: `${gave.length} of ${known.length} losses were at least 1R in profit first`, text: "The trade worked, then gave everything back. Moving the stop to entry at TP1 would have saved these." });
  if (known.length && never.length) out.push({ key: "never", share: pc(never, known), title: `${never.length} of ${known.length} losses never got 0.3R in profit`, text: "These entries were wrong from the start. Stricter entry filters remove more of them than a different stop would." });
  if (quick.length && rows[0]?.kind !== "digits") out.push({ key: "quick", share: pc(quick, L), title: `${quick.length} of ${L.length} losses were stopped within 2 candles`, text: "Very fast stop-outs usually mean the stop sits inside normal noise. A slightly wider ATR stop (with smaller size) often helps." });
  if (hv.length) out.push({ key: "vol", share: pc(hv, L), title: `${hv.length} of ${L.length} losses came when volatility was elevated`, text: "Signals in fast, choppy markets fail more. Consider skipping them when the overview shows high volatility." });
  if (ctr.length) out.push({ key: "counter", share: pc(ctr, L), title: `${ctr.length} of ${L.length} losses were early counter-trend entries`, text: "These trade against the EMA 200 trend. If they lose more than trend trades, turning them off is the simplest fix." });
  return out.sort((a, b) => b.share - a.share);
}

/* ---------- the changes a review may apply (the AI can only pick from these) ---------- */
function setRuleP(k, v) { const r = emaRule(); if (!r) return false; r.p = { ...RULES.ema_system.p, ...r.p, [k]: v }; commit(); return true; }
function setSig(k, v) { sigCfg[k] = v; saveSigCfg(); return true; }
const addTo = (k, v) => { sigCfg[k] = [...new Set([...(sigCfg[k] || []), v])]; saveSigCfg(); return true; };
const normSess = v => { const t = String(v || "").toLowerCase(); if (/late|21/.test(t)) return SESS_LABELS[4]; if (/overlap|\+|london.*new york|new york.*london|12.?16/.test(t)) return SESS_LABELS[2]; if (/asia|tokyo|sydney|00.?07/.test(t)) return SESS_LABELS[0]; if (/london|europe/.test(t)) return SESS_LABELS[1]; if (/new york|\bny\b|us\b|america/.test(t)) return SESS_LABELS[3]; return undefined; };
const normGroup = v => {
  const t = String(v || "").toLowerCase().replace(/[^a-z]/g, ""), gs = [...new Set(symbols.map(x => x.mname).filter(Boolean))];
  return gs.find(g => g.toLowerCase().replace(/[^a-z]/g, "") === t) || gs.find(g => { const k = g.toLowerCase().replace(/[^a-z]/g, ""); return t && (k.includes(t) || t.includes(k)); })
    || (/synth|derived|volatil/.test(t) ? gs.find(g => /derived|synthetic/i.test(g)) : /forex|fx/.test(t) ? gs.find(g => /forex/i.test(g)) : /metal|gold|commod|energ/.test(t) ? gs.find(g => /commod/i.test(g)) : /crypto/.test(t) ? gs.find(g => /crypto/i.test(g)) : undefined);
};
const normSym = v => { const t = String(v || "").trim(), l = t.toLowerCase().replace(/[^a-z0-9]/g, ""); if (symMap[t]) return t; return symbols.find(x => x.name.toLowerCase().replace(/[^a-z0-9]/g, "") === l || x.sym.toLowerCase().replace(/^frx|^cry/, "") === l)?.sym; };
export const ACTIONS = {
  skip_session: { label: v => `Don't signal during the ${v} session`, norm: normSess, valid: v => SESS_LABELS.includes(v), apply: v => addTo("skipSess", v) },
  skip_market_group: { label: v => `Stop signalling ${v}`, norm: normGroup, valid: v => !!v, apply: v => addTo("skipGroups", v) },
  skip_market: { label: v => `Stop signalling ${symMap[v]?.name || v}`, norm: normSym, valid: v => !!symMap[v], apply: v => addTo("skipSyms", v) },
  signal_sides: { label: v => ({ both: "Signal buys and sells", buy: "Signal buys only", sell: "Signal sells only" })[v], norm: v => { const t = String(v).toLowerCase(); return /both|all/.test(t) ? "both" : /buy|long/.test(t) ? "buy" : /sell|short/.test(t) ? "sell" : undefined; }, valid: v => ["both", "buy", "sell"].includes(v), apply: v => setSig("sides", v) },
  scanner_min_score: { label: v => `Only signal when the checklist scores ${v}% or more`, valid: v => +v >= 30 && +v <= 100, apply: v => { strat.minScore = Math.round(+v); commit(); return true; } },
  disable_early: { label: "Turn off early (counter-trend) entries", apply: () => setRuleP("early", 0) },
  disable_pullback: { label: "Turn off pullback entries", apply: () => setRuleP("pullback", 0) },
  disable_break200: { label: "Turn off EMA 200 break entries", apply: () => setRuleP("break200", 0) },
  disable_cross: { label: "Turn off cross + confirmation entries", apply: () => setRuleP("cross", 0) },
  setup_window: { label: v => `Only take crosses from the last ${v} candles`, valid: v => Number.isInteger(+v) && +v >= 2 && +v <= 10, apply: v => setRuleP("within", +v) },
  stop_management: { label: v => ({ none: "Keep the original stop", be: "Move the stop to entry after TP1", trail: "Trail the stop: entry after TP1, TP1 after TP2" })[v], valid: v => ["none", "be", "trail"].includes(v), apply: v => setSig("manage", v) },
  exit_mode: { label: v => v === "trend" ? "Hold winners until the trend changes" : "Close at TP3 instead of holding", valid: v => ["trend", "targets"].includes(v), apply: v => setSig("exitMode", v) },
  stop_atr: { label: v => `Set the stop to ${v} × ATR`, valid: v => +v >= 0.8 && +v <= 4, apply: v => setSig("slAtr", +(+v).toFixed(2)) },
  targets_atr: { label: v => `Set targets to ${v.join(" / ")} × ATR`, valid: v => Array.isArray(v) && v.length === 3 && v.every((x, i) => +x > 0 && +x <= 10 && (i === 0 || +x > +v[i - 1])), apply: v => { setSig("tp1", +v[0]); setSig("tp2", +v[1]); setSig("tp3", +v[2]); return true; } },
  cooldown: { label: v => `Wait ${v} minutes before re-signalling the same market`, valid: v => +v >= 0 && +v <= 1440, apply: v => setSig("cool", +v) },
};
const ACT_ALIAS = { disable_early_entries: "disable_early", early: "disable_early", breakeven: "stop_management", break_even: "stop_management", move_stop_to_entry: "stop_management", trail: "stop_management", stop_distance: "stop_atr", sl_atr: "stop_atr", targets: "targets_atr", tp_atr: "targets_atr", session: "skip_session", avoid_session: "skip_session", skip_sessions: "skip_session", market_group: "skip_market_group", exclude_group: "skip_market_group", remove_market: "skip_market", exclude_market: "skip_market", sides: "signal_sides", direction: "signal_sides", min_score: "scanner_min_score", minimum_score: "scanner_min_score" };
export function normAction(a) {
  if (!a || typeof a !== "object") return null;
  let id = String(a.id || "").trim().toLowerCase(); id = ACTIONS[id] ? id : ACT_ALIAS[id]; if (!id) return null;
  const A = ACTIONS[id]; let v = a.value;
  if (id === "stop_management" && typeof v === "string") { const t = v.toLowerCase(); v = /trail/.test(t) ? "trail" : /entry|break/.test(t) ? "be" : /none|keep/.test(t) ? "none" : v; }
  if (id === "exit_mode" && typeof v === "string") { v = /trend|hold|run/.test(v.toLowerCase()) ? "trend" : /target|tp3/.test(v.toLowerCase()) ? "targets" : v; }
  if (A.norm) v = A.norm(v); else if (Array.isArray(v)) v = v.map(Number); else if (typeof v === "string" && v.trim() !== "" && isFinite(+v)) v = +v;
  if (A.valid && !A.valid(v)) return null;
  return { ...a, id, value: v };
}
export const actionLabel = a => { const L = ACTIONS[a.id].label; return typeof L === "function" ? L(a.value) : L; };

export let applyHist = [];
export function doApply(a) {
  const snap = JSON.stringify({ sigCfg, strat }), label = actionLabel(a);
  if (ACTIONS[a.id].apply(a.value) === false) return false;
  applyHist.push({ snap, label, at: Date.now() }); applyHist = applyHist.slice(-20); save("dtd_apply_hist", applyHist); emit("review");
  return true;
}
export function undoApply() {
  const h = applyHist.pop(); if (!h) { toast("Nothing to undo."); return; }
  save("dtd_apply_hist", applyHist);
  const d = JSON.parse(h.snap);
  Object.keys(sigCfg).forEach(k => delete sigCfg[k]); Object.assign(sigCfg, d.sigCfg); saveSigCfg();
  strat.minScore = d.strat.minScore; strat.rules.splice(0, strat.rules.length, ...d.strat.rules); commit();
  toast(`Undone: ${h.label}`); emit("review");
}
export function activeFilters() {
  const ch = [];
  (sigCfg.skipSess || []).forEach(v => ch.push({ t: `No signals in ${v}`, rm: () => { sigCfg.skipSess = sigCfg.skipSess.filter(x => x !== v); } }));
  (sigCfg.skipGroups || []).forEach(v => ch.push({ t: `No ${v} signals`, rm: () => { sigCfg.skipGroups = sigCfg.skipGroups.filter(x => x !== v); } }));
  (sigCfg.skipSyms || []).forEach(v => ch.push({ t: `No ${symMap[v]?.name || v} signals`, rm: () => { sigCfg.skipSyms = sigCfg.skipSyms.filter(x => x !== v); } }));
  if (sigCfg.sides && sigCfg.sides !== "both") ch.push({ t: sigCfg.sides === "buy" ? "Buys only" : "Sells only", rm: () => { sigCfg.sides = "both"; } });
  return ch;
}
export function removeFilter(f) { f.rm(); saveSigCfg(); emit("review"); toast("Filter removed"); }

/* ---------- built-in review ---------- */
function ruleSuggestions(rows, st, pats) {
  const acts = [], find = [], keep = [], r = emaRule()?.p || {};
  const byK = groupBy(rows, x => x.kind), byG = groupBy(rows, x => x.group), byD = groupBy(rows, x => x.dir > 0 ? "Buys" : "Sells"), byS = groupBy(rows, x => sessionOf(x.hour));
  const kmap = { early: "disable_early", pullback: "disable_pullback", break200: "disable_break200", cross: "disable_cross" }, pmap = { disable_early: "early", disable_pullback: "pullback", disable_break200: "break200", disable_cross: "cross" };
  for (const g of byK) {
    if (g.n >= 5 && g.net < 0 && g.wr < st.wr - 10) { const id = kmap[g.key]; if (id && +(r[pmap[id]] ?? 1) !== 0) acts.push({ id, value: null, reason: `${KIND_LABEL[g.key]}: ${g.n} trades, ${g.wr.toFixed(0)}% won, ${g.net.toFixed(1)}R net, against ${st.wr.toFixed(0)}% overall.` }); }
    if (g.n >= 5 && g.net > 0) keep.push(`${KIND_LABEL[g.key] || g.key}: ${g.wr.toFixed(0)}% won, +${g.net.toFixed(1)}R over ${g.n} trades.`);
  }
  const P = k => pats.find(p => p.key === k);
  if (P("gave") && P("gave").share >= 30) { if (sigCfg.manage === "none") acts.push({ id: "stop_management", value: "be", reason: P("gave").title + "." }); else if (sigCfg.exitMode === "trend") acts.push({ id: "targets_atr", value: [1.2, 2.5, 4], reason: P("gave").title + ": bank profit a little sooner." }); }
  if (P("never") && P("never").share >= 40 && (+r.within || 6) > 3) acts.push({ id: "setup_window", value: 3, reason: P("never").title + ": fresher crosses only." });
  if (P("quick") && P("quick").share >= 35 && sigCfg.slAtr < 2.5) acts.push({ id: "stop_atr", value: +(sigCfg.slAtr + 0.5).toFixed(1), reason: P("quick").title + "." });
  const b = byD.find(x => x.key === "Buys"), s = byD.find(x => x.key === "Sells");
  if (b && s && b.n >= 5 && s.n >= 5) { if (b.net < 0 && s.net > 0) acts.push({ id: "signal_sides", value: "sell", reason: `Buys ${b.net.toFixed(1)}R vs sells +${s.net.toFixed(1)}R.` }); if (s.net < 0 && b.net > 0) acts.push({ id: "signal_sides", value: "buy", reason: `Sells ${s.net.toFixed(1)}R vs buys +${b.net.toFixed(1)}R.` }); }
  const worstS = byS.filter(g => g.n >= 4).sort((a, b) => a.net - b.net)[0];
  if (worstS && worstS.net < 0 && worstS.net < -0.25 * Math.abs(st.net || 1) && !(sigCfg.skipSess || []).includes(worstS.key)) acts.push({ id: "skip_session", value: worstS.key, reason: `${worstS.n} trades, ${worstS.wr.toFixed(0)}% won, ${worstS.net.toFixed(1)}R in this session.` });
  if (worstS && worstS.net < 0) find.push({ title: `Weakest session: ${worstS.key}`, evidence: `${worstS.n} trades, ${worstS.wr.toFixed(0)}% won, ${worstS.net.toFixed(1)}R`, fix: "Skip signals in this window." });
  const worstG = byG.filter(g => g.n >= 4).sort((a, b) => a.net - b.net)[0];
  if (worstG && worstG.net < 0 && byG.length > 1 && worstG.wr < st.wr - 5) acts.push({ id: "skip_market_group", value: worstG.key, reason: `${worstG.n} trades, ${worstG.wr.toFixed(0)}% won, ${worstG.net.toFixed(1)}R.` });
  if (worstG && worstG.net < 0) find.push({ title: `Weakest market group: ${worstG.key}`, evidence: `${worstG.n} trades, ${worstG.wr.toFixed(0)}% won, ${worstG.net.toFixed(1)}R`, fix: "Stop signalling those markets." });
  pats.slice(0, 3).forEach(p => find.push({ title: p.title, evidence: `${p.share}% of losses`, fix: p.text }));
  if (st.avgW > 0 && st.avgW < 1 && st.pf < 1 && sigCfg.exitMode === "targets") acts.push({ id: "exit_mode", value: "trend", reason: `Average win is only ${st.avgW.toFixed(2)}R: let winners run with the trend.` });
  const seen = new Set();
  return {
    summary: st.n < 10 ? `Only ${st.n} closed trades in this period, so treat these as early hints.` : `${st.n} trades, ${st.wr.toFixed(0)}% won, ${st.net > 0 ? "+" : ""}${st.net.toFixed(1)}R net, profit factor ${isFinite(st.pf) ? st.pf.toFixed(2) : "∞"}. ${st.net < 0 ? "The fixes below target the biggest leaks first." : "The system is profitable here; the changes below trim the weakest parts."}`,
    findings: find, actions: acts.filter(a => !seen.has(a.id) && seen.add(a.id)), keep, by: "Built-in review",
  };
}

/* ---------- run a review: the AI when a Claude key is set, otherwise the built-in rules ---------- */
export async function runReview(rows, st, pats) {
  const local = ruleSuggestions(rows, st, pats);
  if (!cfg.apiKey) return { ...local, caution: "Built-in review. Add a Claude API key in Settings for a deeper AI breakdown." };
  const tbl = g => g.map(x => ({ group: KIND_LABEL[x.key] || x.key, trades: x.n, winRate: +x.wr.toFixed(0), netR: +x.net.toFixed(2) }));
  const losses = rows.filter(r => r.R < -0.05).slice(-40).map(r => ({ market: r.name, side: r.dir > 0 ? "buy" : "sell", setup: KIND_LABEL[r.kind] || r.kind, R: +r.R.toFixed(2), maxProfitR: r.mfe != null ? +r.mfe.toFixed(2) : null, heldMin: Math.round(r.held), session: sessionOf(r.hour), vol: r.vol, exit: r.reason }));
  const groupsNow = [...new Set(symbols.map(x => x.mname).filter(Boolean))];
  const fmtV = { skip_session: ` (one of: ${SESS_LABELS.join(" | ")})`, skip_market_group: ` (one of: ${groupsNow.join(" | ")})`, skip_market: " (market name or symbol from the data)", signal_sides: ' ("both"|"buy"|"sell")', scanner_min_score: " (30-100)", setup_window: " (integer 2-10)", stop_management: ' ("none"|"be"|"trail")', exit_mode: ' ("trend"|"targets")', stop_atr: " (0.8-4)", targets_atr: " ([tp1,tp2,tp3] ATR multiples, rising)", cooldown: " (minutes)" };
  const allowed = Object.keys(ACTIONS).map(k => k + (fmtV[k] || " (value null)")).join("\n");
  const prompt = `You are a trading performance coach reviewing results from an automated EMA trend strategy (EMA 20/50 cross with confirmation candle, early counter-trend entries before EMA 200, EMA 200 breaks, pullbacks to EMA 20, 5-minute trend confirmation, ATR stop and targets).
Find what is causing the losses and recommend changes that would have improved results, using ONLY the data below. Be specific and quantitative. Prefer a few high-impact changes. Do not invent numbers.
Overall: ${JSON.stringify({ trades: st.n, winRate: +st.wr.toFixed(1), netR: +st.net.toFixed(2), avgWinR: +st.avgW.toFixed(2), avgLossR: +st.avgL.toFixed(2), profitFactor: isFinite(st.pf) ? +st.pf.toFixed(2) : null })}
By setup: ${JSON.stringify(tbl(groupBy(rows, r => r.kind)))}
By market group: ${JSON.stringify(tbl(groupBy(rows, r => r.group)))}
By direction: ${JSON.stringify(tbl(groupBy(rows, r => r.dir > 0 ? "buys" : "sells")))}
By session: ${JSON.stringify(tbl(groupBy(rows, r => sessionOf(r.hour))))}
Loss patterns: ${JSON.stringify(pats.map(p => ({ pattern: p.title, shareOfLosses: p.share })))}
Recent losing trades: ${JSON.stringify(losses)}
Current settings: ${JSON.stringify({ rule: emaRule()?.p, stopATR: sigCfg.slAtr, targetsATR: [sigCfg.tp1, sigCfg.tp2, sigCfg.tp3], stopManagement: sigCfg.manage, exit: sigCfg.exitMode, cooldownMin: sigCfg.cool })}
Allowed action ids (value format):\n${allowed}
Every finding whose fix is a setting change MUST also appear in "actions" using an allowed id and value. Only use ids from the list.
Reply ONLY with JSON: {"summary":"2-3 sentences","findings":[{"title":"","evidence":"numbers from the data","fix":"what to do","action":{"id":"","value":null}}],"actions":[{"id":"","value":null,"reason":"short, with numbers"}],"keep":["what is working"],"caution":"sample-size or other caveat, or empty"}`;
  try {
    const t = await askClaude(prompt, 1800);
    const j = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
    return { ...j, by: "AI review by Claude" };
  } catch (e) { return { ...local, caution: `The AI review didn't work (${e.message}), so this is the built-in review.` }; }
}
/* split an advice object into actions the app can apply and suggestions it can't */
export function splitActions(adv) {
  const raw = (adv.actions || []).concat((adv.findings || []).map(f => f.action).filter(Boolean));
  const acts = [], manual = [], seen = new Set();
  for (const r of raw) { const a = normAction(r); if (a) { const k = a.id + JSON.stringify(a.value); if (!seen.has(k)) { seen.add(k); acts.push(a); } } else if (r && (r.reason || r.id)) manual.push(r); }
  return { acts, manual };
}
export function initReview() { applyHist = load("dtd_apply_hist", []); }

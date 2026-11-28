import { useState } from "react";
import { useBus, cfg, saveCfg, toast } from "../core/store.js";
import { symbols } from "../core/deriv.js";
import { RULES, GROUPS, ONLY, TF } from "../core/ind.js";
import { strat, commit, addRule, resetStrategy, buildStrategyFromText, results, scan, scanState, marketGroups, marketSel, setMarket, scanTargets, setAutoScan, sigCfg, saveSigCfg, fp } from "../core/engine.js";
import LeaseBar from "../ui/LeaseBar.jsx";
import { sync } from "../core/store.js";
import { ago } from "../core/util.js";
import { Card, Btn, Seg, Field, Num, Toggle, Pill, Empty, Icon, SureBtn } from "../ui/kit.jsx";

function ResultRow({ r }) {
  const [open, setOpen] = useState(false);
  const sig = r.signal, side = sig === "sell" ? r.sell : r.buy;
  return (
    <div className="dk-res">
      <button type="button" className="dk-row" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="dk-grow"><b>{r.s.name}</b><small>{fp(r.s.sym, r.price)}{r.stale ? " · rescan needed" : ""}{r.err ? " · " + r.err : ""}</small></span>
        <span className="dk-scorebars"><span className="dk-b"><i style={{ width: r.buyPct + "%" }} /></span><small>{r.buyPct}%</small><span className="dk-s"><i style={{ width: r.sellPct + "%" }} /></span><small>{r.sellPct}%</small></span>
        {sig === "buy" ? <Pill tone="buy">BUY</Pill> : sig === "sell" ? <Pill tone="sell">SELL</Pill> : sig === "err" ? <Pill tone="warn">ERR</Pill> : <Pill>—</Pill>}
      </button>
      {open && <ul className="dk-checks">{(side || []).map((x, i) => <li key={i} className={x.na ? "is-na" : x.pass ? "is-p" : x.pass === false ? "is-f" : ""}><span>{x.na ? "–" : x.pass ? "✓" : x.pass === false ? "✗" : "?"}</span>{x.must && !x.na && <em>MUST</em>}{x.tip}</li>)}</ul>}
    </div>
  );
}

function RuleCard({ r, i }) {
  const def = RULES[r.type];
  const upd = fn => { fn(); commit(); };
  return (
    <div className="dk-rule">
      <div className="dk-rule-h"><span className="dk-num">{i + 1}</span>
        <select className="input" value={r.type} onChange={e => upd(() => { r.type = e.target.value; r.p = { ...RULES[r.type].p }; r.only = RULES[r.type].only || "all"; })}>
          {GROUPS.map(g => <optgroup key={g} label={g}>{Object.entries(RULES).filter(([, v]) => v.group === g).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</optgroup>)}
        </select>
        <button type="button" className="dk-iconbtn" aria-label="Remove rule" onClick={() => upd(() => strat.rules.splice(i, 1))}><Icon name="trash" size={18} /></button>
      </div>
      <p className="muted dk-small">{def.desc({ ...def.p, ...r.p })}</p>
      <div className="dk-grid3">
        {def.src !== "ticks" && <Field label="Timeframe"><select className="input" value={r.tf} onChange={e => upd(() => (r.tf = e.target.value))}>{Object.keys(TF).map(t => <option key={t}>{t}</option>)}</select></Field>}
        <Field label="Markets"><select className="input" value={r.only || "all"} onChange={e => upd(() => (r.only = e.target.value))}>{Object.entries(ONLY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {Object.keys(def.p).map(k => <Field key={k} label={k}><Num value={r.p[k] ?? def.p[k]} step="any" onChange={v => upd(() => (r.p[k] = v))} /></Field>)}
      </div>
      <Toggle label="Required (MUST pass)" checked={r.must} onChange={v => upd(() => (r.must = v))} />
    </div>
  );
}

export default function Scanner() {
  useBus("scan", "strat", "symbols", "sigcfg", "cfg", "lease");
  const [onlySig, setOnlySig] = useState(true), [text, setText] = useState(""), [note, setNote] = useState(""), [aiBusy, setAiBusy] = useState(false), [tab, setTab] = useState("results");
  const tg = new Set(scanTargets().map(s => s.sym));
  let rows = Object.values(results).filter(r => tg.has(r.s.sym));
  const nb = rows.filter(r => r.signal === "buy").length, ns = rows.filter(r => r.signal === "sell").length;
  if (onlySig) rows = rows.filter(r => r.signal === "buy" || r.signal === "sell");
  rows.sort((a, b) => ((b.signal === "buy" || b.signal === "sell") - (a.signal === "buy" || a.signal === "sell")) || (Math.max(b.buyPct, b.sellPct) - Math.max(a.buyPct, a.sellPct)));
  const S = (k, v) => { sigCfg[k] = v; saveSigCfg(); };
  const build = async () => {
    if (!text.trim()) { setNote("Describe your strategy in the box first."); return; }
    setAiBusy(true); setNote(cfg.apiKey ? "Claude is reading your strategy…" : "");
    try { setNote(await buildStrategyFromText(text)); } catch (e) { setNote(e.message); }
    setAiBusy(false);
  };
  return (
    <div className="dk-screen">
      <LeaseBar />
      <Seg full value={tab} onChange={setTab} options={[["results", "Scan"], ["strategy", "Strategy"], ["levels", "Stops & targets"]]} />

      {tab === "results" && <>
        <Card title="Scan" action={<Btn small kind="primary" icon="scan" onClick={() => scan()} disabled={scanState.running || !symbols.length}>{scanState.running ? `${scanState.done}/${scanState.total}` : "Scan now"}</Btn>}>
          {scanState.running && <div className="dk-prog"><i style={{ width: (100 * scanState.done / Math.max(1, scanState.total)) + "%" }} /></div>}
          <div className="dk-minis"><span>Markets <b>{tg.size}</b></span><span>Buy <b className="up">{nb}</b></span><span>Sell <b className="down">{ns}</b></span><span>{scanState.at ? "Scanned " + ago(scanState.at) : "Not scanned yet"}</span></div>
          <div className="dk-chips">{marketGroups().map(([k, n]) => (
            <button key={k} type="button" className={`dk-chip ${marketSel?.[k] ? "is-on" : ""}`} onClick={() => setMarket(k, !marketSel?.[k])}>{n} <small>{symbols.filter(s => s.market === k).length}</small></button>))}</div>
          <Field label="Scan automatically" hint={sync.leader ? "Runs on this device while the desk is open. New signals go to subscribers." : "Only the device running auto-scan scans on a timer."}><select className="input" value={cfg.autoScan} onChange={e => { setAutoScan(+e.target.value); saveCfg(); }}>
            {[[0, "Off"], [2, "Every 2 minutes"], [5, "Every 5 minutes"], [10, "Every 10 minutes"], [15, "Every 15 minutes"], [30, "Every 30 minutes"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Toggle label="Show signals only" checked={onlySig} onChange={setOnlySig} />
        </Card>
        {!rows.length ? <div className="panel"><Empty icon="scan" title={Object.keys(results).length ? "No market passes right now" : "Press Scan now"}>{Object.keys(results).length ? "Turn off “Show signals only” to see every market's checklist score." : `${tg.size} markets selected.`}</Empty></div>
          : <Card className="dk-flush">{rows.map(r => <ResultRow key={r.s.sym} r={r} />)}</Card>}
      </>}

      {tab === "strategy" && <>
        <Card title="Describe your strategy">
          <textarea className="input textarea" rows={4} value={text} onChange={e => setText(e.target.value)} placeholder="e.g. EMA 20 and 50 cross on 15m, trade with EMA 200, 5 minute confirmation" />
          <Btn block icon="bolt" onClick={build} disabled={aiBusy}>{aiBusy ? "Building…" : cfg.apiKey ? "Build rules with AI" : "Build rules (built-in reader)"}</Btn>
          {note && <p className="muted dk-small">{note}</p>}
        </Card>
        <Card title={`Checklist · ${strat.rules.length} rule${strat.rules.length === 1 ? "" : "s"}`}>
          <Field label="Signal when the checklist scores at least (%)" hint="MUST rules always have to pass."><Num value={strat.minScore} min={0} max={100} onChange={v => { strat.minScore = v; commit(); }} /></Field>
          {strat.rules.map((r, i) => <RuleCard key={i + r.type} r={r} i={i} />)}
          {!strat.rules.length && <p className="muted">No rules yet. Add one, or describe your strategy above.</p>}
          <div className="dk-btnrow"><Btn icon="plus" onClick={addRule}>Add rule</Btn><SureBtn kind="ghost" onConfirm={() => { resetStrategy(); toast("Default strategy restored"); }}>Reset to default</SureBtn></div>
        </Card>
      </>}

      {tab === "levels" && <Card title="Entry, stop loss and targets">
        <div className="dk-grid2">
          <Field label="Exit"><select className="input" value={sigCfg.exitMode} onChange={e => S("exitMode", e.target.value)}><option value="trend">Hold until the trend changes</option><option value="targets">Close at TP3</option></select></Field>
          <Field label="Entry"><select className="input" value={sigCfg.entryMode} onChange={e => S("entryMode", e.target.value)}><option value="market">Market price</option><option value="fvg">Limit at FVG midpoint</option></select></Field>
          <Field label="Stop loss"><select className="input" value={sigCfg.slMode} onChange={e => S("slMode", e.target.value)}><option value="atr">ATR distance</option><option value="smc">Beyond swing / FVG + buffer</option></select></Field>
          <Field label="Stop management"><select className="input" value={sigCfg.manage} onChange={e => S("manage", e.target.value)}><option value="none">Keep the original stop</option><option value="be">Entry after TP1</option><option value="trail">Trail: entry after TP1, TP1 after TP2</option></select></Field>
          <Field label="Stop (× ATR)"><Num value={sigCfg.slAtr} step={0.1} min={0.2} onChange={v => S("slAtr", v)} /></Field>
          <Field label="Widest stop (× ATR)"><Num value={sigCfg.slMax} step={0.1} min={0.5} onChange={v => S("slMax", v)} /></Field>
          <Field label="TP1 (× ATR)"><Num value={sigCfg.tp1} step={0.1} min={0.1} onChange={v => S("tp1", v)} /></Field>
          <Field label="TP2 (× ATR)"><Num value={sigCfg.tp2} step={0.1} min={0.1} onChange={v => S("tp2", v)} /></Field>
          <Field label="TP3 (× ATR)"><Num value={sigCfg.tp3} step={0.1} min={0.1} onChange={v => S("tp3", v)} /></Field>
          <Field label="Re-signal after (min)"><Num value={sigCfg.cool} step={5} min={0} onChange={v => S("cool", v)} /></Field>
          <Field label="Cancel unfilled limit (h)"><Num value={sigCfg.pendH} min={1} onChange={v => S("pendH", v)} /></Field>
          <Field label="Expire before TP1 (h)"><Num value={sigCfg.expH} min={1} onChange={v => S("expH", v)} /></Field>
        </div>
        <p className="muted dk-small">ATR(14) comes from the strategy's main timeframe. 1R is the distance from entry to stop loss.</p>
      </Card>}
    </div>
  );
}

import { useState } from "react";
import { useBus, toast } from "../core/store.js";
import { sessionOf } from "../core/engine.js";
import { reviewRows, rstats, groupBy, lossPatterns, runReview, splitActions, actionLabel, doApply, undoApply, applyHist, activeFilters, removeFilter, KIND_LABEL } from "../core/review.js";
import { cfg } from "../core/store.js";
import { Card, Btn, Seg, Empty, Stat, Icon } from "../ui/kit.jsx";
import { money } from "../core/util.js";

function Breakdown({ title, groups }) {
  if (!groups.length) return null;
  return (
    <div className="dk-bd"><h4>{title}</h4>
      {groups.slice(0, 6).map(g => (
        <div key={g.key} className="dk-bd-row">
          <span className="dk-grow">{KIND_LABEL[g.key] || g.key}<small>{g.n} trades · {g.wr.toFixed(0)}% won</small></span>
          <div className="dk-wb"><i style={{ width: g.wr.toFixed(0) + "%" }} /></div>
          <b className={g.net > 0 ? "up" : g.net < 0 ? "down" : ""}>{g.net > 0 ? "+" : ""}{g.net.toFixed(1)}R</b>
        </div>))}
    </div>
  );
}

function Advice({ adv }) {
  useBus("review");
  const { acts, manual } = splitActions(adv);
  const [applied, setApplied] = useState({});
  const apply = list => {
    const ok = {}; let n = 0;
    list.forEach(i => { if (!applied[i] && doApply(acts[i])) { ok[i] = true; n++; } });
    setApplied(a => ({ ...a, ...ok }));
    if (n) toast(`Applied ${n} change${n > 1 ? "s" : ""}. You can undo below.`, "buy");
  };
  const left = acts.map((_, i) => i).filter(i => !applied[i]);
  return (
    <div className="dk-advice">
      <span className="dk-by"><Icon name={adv.by?.startsWith("AI") ? "bolt" : "review"} size={14} /> {adv.by}</span>
      <p className="dk-lead">{adv.summary}</p>
      {(adv.findings || []).length > 0 && <><h4>What's costing you</h4>
        {adv.findings.map((x, i) => <div key={i} className="dk-find"><b>{x.title}</b>{x.evidence && <small>{x.evidence}</small>}{x.fix && <p>{x.fix}</p>}</div>)}</>}
      <div className="dk-sec-row"><h4>Suggested changes</h4>{left.length > 1 && <Btn small kind="primary" onClick={() => apply(left)}>Apply all</Btn>}</div>
      {acts.length ? acts.map((a, i) => (
        <div key={i} className="dk-act"><div className="dk-grow"><b>{actionLabel(a)}</b><small>{a.reason}</small></div>
          <Btn small kind={applied[i] ? "ghost" : ""} disabled={applied[i]} onClick={() => apply([i])}>{applied[i] ? "Applied ✓" : "Apply"}</Btn></div>
      )) : <p className="muted">No setting changes recommended from this sample.</p>}
      {manual.length > 0 && <p className="muted dk-small">Also suggested, but not a setting the app can change for you: {manual.map(m => m.reason || m.id).join(" · ")}</p>}
      {(adv.keep || []).length > 0 && <><h4>Keep doing</h4>{adv.keep.map((k, i) => <div key={i} className="dk-find ok">{k}</div>)}</>}
      {adv.caution && <p className="muted dk-small">{adv.caution}</p>}
    </div>
  );
}

export default function Review() {
  useBus("signals", "dt", "review", "sigcfg");
  const [src, setSrc] = useState("signals"), [days, setDays] = useState(30), [adv, setAdv] = useState(null), [busy, setBusy] = useState(false);
  const rows = reviewRows(src, days), st = rstats(rows), pats = lossPatterns(rows), filters = activeFilters();
  const run = async () => { setBusy(true); setAdv(null); try { setAdv(await runReview(rows, st, pats)); } finally { setBusy(false); } };
  const f = x => isFinite(x) ? x.toFixed(2) : "∞";
  return (
    <div className="dk-screen">
      <Card className="dk-compact">
        <Seg full value={src} onChange={v => { setSrc(v); setAdv(null); }} options={[["signals", "Signals"], ["fast", "Fast trader"]]} />
        <Seg full value={days} onChange={v => { setDays(v); setAdv(null); }} options={[[7, "7 days"], [30, "30 days"], [0, "All time"]]} />
      </Card>
      {!st.n ? <div className="panel"><Empty icon="review" title="Nothing to review yet">Once {src === "fast" ? "Fast trader trades" : "signals"} close in this period, this shows what's working, what's losing, and why.</Empty></div> : <>
        <div className="dk-stats4">
          <Stat label="Trades" value={st.n} /><Stat label="Win rate" value={st.wr.toFixed(0) + "%"} />
          <Stat label={src === "fast" ? "Net (× stake)" : "Net"} value={(st.net > 0 ? "+" : "") + st.net.toFixed(1) + "R"} tone={st.net > 0 ? "up" : st.net < 0 ? "down" : ""} sub={st.money != null ? money(st.money, st.cur) : null} />
          <Stat label="Profit factor" value={f(st.pf)} />
        </div>
        <Card title="Breakdown">
          <Breakdown title="By setup" groups={groupBy(rows, r => r.kind)} />
          <Breakdown title="By market group" groups={groupBy(rows, r => r.group)} />
          <Breakdown title="By direction" groups={groupBy(rows, r => r.dir > 0 ? (src === "fast" ? "Even / Up" : "Buys") : (src === "fast" ? "Odd / Down" : "Sells"))} />
          <Breakdown title="By session (UTC)" groups={groupBy(rows, r => sessionOf(r.hour))} />
        </Card>
        {pats.length > 0 && <Card title="Why the losses happened">{pats.map(p => <div key={p.key} className="dk-find"><b>{p.title}</b><p>{p.text}</p></div>)}</Card>}
        <Card title="Find my mistakes" action={<small className="muted">{cfg.apiKey ? "AI" : "Built-in"}</small>}>
          <p className="muted dk-small">{cfg.apiKey ? "Sends a summary of your results and recent losses (market, side, setup, result; no account details) to Claude for a breakdown." : "Uses the built-in rules. Add a Claude API key in Settings for a deeper AI breakdown."}</p>
          <Btn kind="primary" block icon="bolt" onClick={run} disabled={busy}>{busy ? "Analysing…" : "Analyse my trades"}</Btn>
          {adv && <Advice adv={adv} />}
        </Card>
      </>}
      {(filters.length > 0 || applyHist.length > 0) && <Card title="Active changes">
        {filters.map((x, i) => <div key={i} className="dk-row"><span className="dk-grow">{x.t}</span><Btn small kind="ghost" icon="close" aria-label="Remove" onClick={() => removeFilter(x)} /></div>)}
        {applyHist.length > 0 && <Btn block kind="ghost" icon="back" onClick={undoApply}>Undo: {applyHist[applyHist.length - 1].label}</Btn>}
        <p className="muted dk-small">These apply to new signals for every subscriber, and to everything sent to MT5.</p>
      </Card>}
      <p className="dk-fine">Small samples mislead: judge a change over at least 20 to 30 trades.</p>
    </div>
  );
}

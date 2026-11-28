import { useState } from "react";
import { useBus, toast } from "../core/store.js";
import { signals, sigStats, floatR, fp, closeSig, saveSignals, removeSignal, clearClosed, sigText } from "../core/engine.js";
import { m5, sendSignalNow } from "../core/mt5.js";
import { pubCfg, publishNow } from "../core/publish.js";
import { ago, isGold } from "../core/util.js";
import { Btn, Seg, Pill, Empty, SureBtn } from "../ui/kit.jsx";
import LeaseBar from "../ui/LeaseBar.jsx";

/* The level strip used on both the desk and the subscriber dashboard */
export function Levels({ sym, entry, sl, sl0, tps, hit = [], pending, stopped, fmt = fp }) {
  const moved = sl0 != null && Math.abs(sl - sl0) > 1e-12;
  return (
    <div className="dk-lv">
      <div className={pending ? "is-pend" : ""}><span>Entry</span><b>{fmt(sym, entry)}</b></div>
      <div className={stopped ? "is-stop" : ""}><span>{moved ? "SL moved" : "Stop loss"}</span><b>{fmt(sym, sl)}</b></div>
      {tps.map((t, i) => <div key={i} className={hit[i] ? "is-hit" : ""}><span>TP{i + 1}{hit[i] ? " ✓" : ""}</span><b>{fmt(sym, t)}</b></div>)}
    </div>
  );
}
export function Track({ entry, sl0, tps, last, closed }) {
  // Stop on the left, final target on the right, for buys and sells alike.
  const lo = sl0, span = (tps[tps.length - 1] - lo) || 1;
  const pos = x => Math.max(0, Math.min(100, 100 * (x - lo) / span)), eP = pos(entry);
  return (
    <div className="dk-track" style={{ background: `linear-gradient(to right,var(--down-soft) 0 ${eP}%,var(--up-soft) ${eP}% 100%)` }} aria-hidden="true">
      <i style={{ left: eP + "%" }} />{tps.slice(0, -1).map((t, k) => <i key={k} style={{ left: pos(t) + "%" }} />)}
      {!closed && last != null && <em style={{ left: pos(last) + "%" }} />}
    </div>
  );
}

const PUB = { sent: ["Published", "buy"], error: ["Not published", "sell"], skipped: ["Already open", "warn"] };

function SigCard({ s }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const R = s.status === "closed" ? s.result : floatR(s);
  const status = s.status === "pending" ? "Waiting for the limit to fill" : s.status === "active" ? (s.hit[2] ? "TP3 hit, riding the trend" : s.hit[1] ? "TP2 hit, running" : s.hit[0] ? "TP1 hit, running" : "Running") : s.reason;
  const copy = async () => { try { await navigator.clipboard.writeText(sigText(s)); toast("Signal copied"); } catch (e) { toast("Couldn't copy on this browser", "sell"); } };
  const pub = s.pub ? PUB[s.pub.state] : null;
  return (
    <article className={`panel dk-sig ${s.status === "closed" ? "is-closed" : ""}`}>
      <button type="button" className="dk-sig-top" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Pill tone={s.dir > 0 ? "buy" : "sell"}>{s.dir > 0 ? "BUY" : "SELL"}{s.status === "pending" ? " LIMIT" : ""}</Pill>
        <span className="dk-grow"><b>{s.name}</b><small>{s.tf}, checklist {s.score}%, {ago(s.created)}</small></span>
        <span className={`dk-rr ${R > 0 ? "up" : R < 0 ? "down" : ""}`}>{s.status === "pending" ? "not filled" : (R > 0 ? "+" : "") + (+R).toFixed(2) + "R"}</span>
      </button>
      <Track entry={s.entry} sl0={s.sl0} tps={s.tps} last={s.last} closed={s.status === "closed"} />
      <Levels sym={s.sym} entry={s.entry} sl={s.sl} sl0={s.sl0} tps={s.tps} hit={s.hit} pending={s.status === "pending"} stopped={s.status === "closed" && /Stop|Breakeven/.test(s.reason)} />
      <div className="dk-sig-status">
        <span>{status}</span>
        {pub ? <Pill tone={pub[1]}>{pub[0]}{s.pub.trades ? ` · ${s.pub.trades} auto-trade` : ""}</Pill> : s.status !== "closed" && <Pill>{s.status === "pending" ? "Publishes when filled" : pubCfg.mode === "off" ? "Publishing off" : pubCfg.mode === "manual" ? "Not published" : "Publishing…"}</Pill>}
      </div>
      {s.pub?.err && s.pub.state !== "sent" && <p className="dk-err">{s.pub.err}</p>}
      {open && <div className="dk-sig-more">
        {s.setup && <p>{s.setup}</p>}
        <ul className="dk-facts">
          <li>Live price <b>{fp(s.sym, s.last)}</b></li>
          {Math.abs(s.sl - s.sl0) > 1e-12 && <li>Original stop <b>{fp(s.sym, s.sl0)}</b></li>}
          <li>Targets <b>{s.rs.map(r => r + "R").join(", ")}</b></li>
          <li>Stop: {s.how}</li>
          {s.exit === "trend" && s.status !== "closed" && <li>Holds until the trend changes (EMA 20/50 flip or a close back across EMA 200)</li>}
        </ul>
        <div className="dk-acts">
          {s.status === "active" && (!s.pub || s.pub.state === "error") && <Btn small kind="primary" icon="upload" disabled={busy} onClick={async () => { setBusy(true); await publishNow(s); setBusy(false); }}>{busy ? "Publishing…" : "Publish to subscribers"}</Btn>}
          <Btn small icon="copy" onClick={copy}>Copy</Btn>
          {s.status !== "closed" && m5.on && <Btn small icon="send" onClick={() => sendSignalNow(s)}>Send to my MT5</Btn>}
          {s.status !== "closed"
            ? <SureBtn small kind="danger" onConfirm={() => { closeSig(s, s.status === "pending" ? "Cancelled by you" : "Closed by you", floatR(s)); saveSignals(); }}>Close now</SureBtn>
            : <Btn small kind="ghost" icon="trash" onClick={() => removeSignal(s)}>Remove from desk</Btn>}
        </div>
      </div>}
    </article>
  );
}

export default function Signals() {
  useBus("signals", "m5", "pub", "lease");
  const [view, setView] = useState("active");
  const st = sigStats(), op = signals.filter(x => x.status !== "closed"), cl = signals.filter(x => x.status === "closed");
  const list = (view === "active" ? op : view === "closed" ? cl : signals).slice().sort((a, b) => b.created - a.created);
  const gold = list.filter(s => isGold(s.sym)), rest = list.filter(s => !isGold(s.sym));
  return (
    <div className="dk-screen">
      <LeaseBar />
      <div className="dk-head-row">
        <Seg full value={view} onChange={setView} label="Which signals" options={[["active", `Active ${op.length}`], ["closed", `Closed ${cl.length}`], ["all", "All"]]} />
      </div>
      <div className="dk-minis">
        <span>Won <b>{st.w}</b></span><span>Lost <b>{st.l}</b></span>
        <span>Win rate <b>{st.w + st.l ? Math.round(100 * st.w / (st.w + st.l)) + "%" : "–"}</b></span>
        <span>Net <b className={st.net > 0 ? "up" : st.net < 0 ? "down" : ""}>{st.net > 0 ? "+" : ""}{st.net.toFixed(1)}R</b></span>
      </div>
      {!list.length ? <div className="panel"><Empty icon="signals" title={view === "closed" ? "No closed signals yet" : "No live signals"}>
        {view === "closed" ? "Results appear here once signals finish." : "The scanner checks the markets every few minutes. When one passes the strategy, it appears here with entry, stop loss and three targets, and goes out to subscribers."}</Empty></div> : <>
        {gold.length > 0 && <div className="dk-goldsec"><h3 className="dk-sec-h is-gold">Gold</h3><div className="dk-sig-grid">{gold.map(s => <SigCard key={s.id} s={s} />)}</div></div>}
        {rest.length > 0 && <>{gold.length > 0 && <h3 className="dk-sec-h">Other markets</h3>}<div className="dk-sig-grid">{rest.map(s => <SigCard key={s.id} s={s} />)}</div></>}
      </>}
      {view === "closed" && cl.length > 0 && <SureBtn kind="ghost" block icon="trash" onConfirm={clearClosed}>Clear closed signals from the desk</SureBtn>}
      <p className="dk-fine">Clearing the desk doesn't change the public track record. Tap a signal for details and actions.</p>
    </div>
  );
}

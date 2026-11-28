import { useEffect, useState } from "react";
import { useBus } from "../core/store.js";
import { dacc, getMults, symMap } from "../core/deriv.js";
import { fastCfg, saveFast, ds, dt, dsScan, dsUniverse, digStats, dsName, dtCur, dtPlace, dtStart, dtStop, dtClose, sessionStats, payoutRatio, stopLiveDigits } from "../core/fast.js";
import { money } from "../core/util.js";
import { Card, Btn, Seg, Field, Num, Toggle, Pill, Empty, Sheet, Stat, Icon } from "../ui/kit.jsx";

function ModeCard() {
  const m = fastCfg.mode;
  return (
    <Card title="Trading mode" className="dk-compact">
      <Seg full value={m} onChange={v => { if (dt.running) return; fastCfg.mode = v; saveFast(); }} options={[["paper", "Paper"], ["demo", "Demo"], ["real", "Real"]]} />
      <p className={`dk-banner ${m === "real" ? "is-danger" : ""}`}>
        {m === "paper" ? <>Simulated trades on live prices. Paper balance <b>{money(fastCfg.paper ?? 10000, "USD")}</b></>
          : dacc.status === "on" ? <>{m === "demo" ? "Demo" : "Real money"} on <b>{dacc.info?.loginid}</b> · {money(dacc.bal, dacc.cur)}</>
          : <>Link your Deriv account in <b>Settings</b> to trade {m}.</>}
      </p>
      {m === "real" && <Field label="To trade real money, type I ACCEPT THE RISK"><input defaultValue={dt.confirm} onChange={e => (dt.confirm = e.target.value)} autoCapitalize="characters" /></Field>}
    </Card>
  );
}

function ScanList() {
  useBus("ds");
  const f = fastCfg.ds, dig = f.type === "digits";
  const rows = dig ? ds.res.filter(r => "ev" in r).slice().sort((a, b) => b.bias - a.bias) : ds.res.filter(r => "ready" in r);
  const load = (sym, side) => { f.sym = sym; f.side = side; saveFast(); document.getElementById("tradeCard")?.scrollIntoView({ behavior: "smooth" }); };
  if (!rows.length) return <Empty icon="scan" title={ds.busy ? "Scanning…" : "Press Scan"}>{dig ? "Reads the last 1000 ticks of every volatility index." : "Ranks markets with the fast strategy (15m and 5m trends agree, plus a 1m trigger)."}</Empty>;
  return (
    <div className="dk-rows">{rows.map(r => dig ? (
      <div key={r.sym} className="dk-row dk-scanrow">
        <span className="dk-grow"><b>{dsName(r.sym)}</b>
          <small><span className={r.ev > 50 ? "up" : ""}>Even {r.ev.toFixed(0)}%</span> · <span className={r.od > 50 ? "up" : ""}>Odd {r.od.toFixed(0)}%</span> · streak {r.streak}× {r.streakSide}</small>
          <small className="dk-mono dk-digits">{r.last.join(" ")}</small></span>
        <span className="dk-col"><Pill tone={r.pick === "even" ? "buy" : "sell"}>{r.pick.toUpperCase()}</Pill><small className="muted">{Math.abs(r.z) < 1 ? "noise" : Math.abs(r.z) < 2 ? "weak" : "unusual"}</small></span>
        <Btn small onClick={() => load(r.sym, r.pick)}>Load</Btn>
      </div>) : (
      <div key={r.sym} className="dk-row dk-scanrow">
        <span className="dk-grow"><b>{dsName(r.sym)}</b><small>{r.ready ? `${r.trigger} · score ${r.score}` : r.why}</small></span>
        {r.ready ? <Pill tone={r.dir > 0 ? "buy" : "sell"}>{r.dir > 0 ? "UP" : "DOWN"}</Pill> : <small className="muted">wait</small>}
        {r.dir ? <Btn small onClick={() => load(r.sym, r.dir > 0 ? "up" : "down")}>Load</Btn> : <span style={{ width: 58 }} />}
      </div>))}</div>
  );
}

function LimitsSheet({ open, onClose }) {
  const f = fastCfg.ds, set = k => v => { f[k] = v; saveFast(); };
  return (
    <Sheet open={open} onClose={onClose} title="Session limits">
      <div className="dk-grid2">
        <Field label="Profit target"><Num value={f.target} min={0.5} step={0.5} onChange={set("target")} /></Field>
        <Field label="Stop after losing"><Num value={f.maxLoss} min={0.5} step={0.5} onChange={set("maxLoss")} /></Field>
        <Field label="Max trades"><Num value={f.maxTrades} min={1} onChange={set("maxTrades")} /></Field>
        <Field label="Pause between (s)"><Num value={f.pause} min={0} onChange={set("pause")} /></Field>
      </div>
      <p className="muted">Auto stops at the target, at the loss limit, after the max number of trades, or before a trade that could push you past the loss limit. The stake stays the same after a loss.</p>
      <Btn kind="primary" block onClick={onClose}>Done</Btn>
    </Sheet>
  );
}

export default function Fast() {
  useBus("fast", "dt", "dacc", "symbols");
  const f = fastCfg.ds, dig = f.type === "digits", cur = dtCur();
  const [limits, setLimits] = useState(false), [mults, setMults] = useState([]), [busy, setBusy] = useState(false);
  useEffect(() => { if (!ds.res.length && !ds.busy) dsScan(); }, [f.type]);
  useEffect(() => { if (!dig && f.sym) getMults(f.sym).then(setMults); }, [f.sym, f.type]);
  const uni = dsUniverse(); if (f.sym && symMap[f.sym] && !uni.some(s => s.sym === f.sym)) uni.unshift(symMap[f.sym]);
  const s = dt.startedAt ? sessionStats() : { pl: 0, n: 0, w: 0, l: 0, open: 0 };
  const pctBar = s.pl >= 0 ? Math.min(50, 50 * s.pl / f.target) : Math.max(-50, 50 * s.pl / f.maxLoss);
  const pk = payoutRatio(f.sym, f.side, f.ticks);
  const set = k => v => { f[k] = v; saveFast(); };
  const recent = dt.trades.slice(-25).reverse(), openN = dt.trades.filter(t => t.status === "open").length;
  return (
    <div className="dk-screen">
      <ModeCard />

      <Card title="Deriv scanner" action={<Btn small kind="primary" icon="scan" onClick={dsScan} disabled={ds.busy}>{ds.busy ? "Scanning" : "Scan"}</Btn>}>
        <Seg full value={f.type} onChange={v => { if (dt.running) return; f.type = v; f.sym = ""; ds.res = []; saveFast(); dsScan(); }} options={[["digits", "Even / Odd"], ["mult", "Multipliers"]]} />
        {dig ? <details className="dk-warn"><summary><Icon name="info" size={16} /> Read this before trading Even/Odd</summary>
          <p>The last digit of volatility indices comes from Deriv's certified random number generator. The scanner shows how often even or odd came up recently, but that does <b>not</b> predict the next digit. Every tick is about 50/50, and a win pays about 95% of the stake, so you lose a little per trade on average. Keep stakes small and the loss limit on.</p></details>
          : <p className="muted">Each trade has a take-profit and stop-loss amount on Deriv's servers. The stop loss can never be more than the stake.</p>}
        <div className="dk-grid2">
          {dig ? <Field label="Look back"><select value={f.win} onChange={e => { f.win = +e.target.value; ds.res = dsUniverse().map(x => digStats(x.sym)).filter(Boolean); saveFast(); }}>
              {[50, 100, 300, 1000].map(n => <option key={n} value={n}>Last {n} ticks</option>)}</select></Field>
            : <Field label="Markets"><select value={f.scope} onChange={e => { f.scope = e.target.value; ds.res = []; saveFast(); dsScan(); }}>
              <option value="vol">Volatility indices</option><option value="syn">All synthetics</option><option value="fxc">Forex, gold, energies</option><option value="watch">My watchlist</option></select></Field>}
          {dig && <Toggle label="Update live" checked={f.live} onChange={v => { f.live = v; saveFast(); v ? dsScan() : stopLiveDigits(); }} />}
        </div>
        <ScanList />
      </Card>

      <div id="tradeCard"><Card title="Trade" action={<Pill tone={dt.running ? (fastCfg.mode === "real" ? "sell" : "buy") : ""}>{dt.running ? "Auto running" : "Stopped"}</Pill>}>
        <Field label="Market"><select value={f.sym} onChange={e => { f.sym = e.target.value; saveFast(); }}>
          <option value="">Choose a market…</option>{uni.map(x => <option key={x.sym} value={x.sym}>{x.name}</option>)}</select></Field>
        <Field label="Prediction"><Seg full value={f.side} onChange={set("side")} options={dig ? [["even", "Even"], ["odd", "Odd"]] : [["up", "Up ▲"], ["down", "Down ▼"]]} /></Field>
        <div className="dk-grid2">
          <Field label={`Stake (${cur})`}><Num value={f.stake} min={0.35} step={0.5} onChange={set("stake")} /></Field>
          {dig ? <Field label="Duration (ticks)"><Num value={f.ticks} min={1} max={10} onChange={set("ticks")} /></Field>
            : <Field label="Multiplier"><select value={f.mult} onChange={e => { f.mult = +e.target.value; saveFast(); }}>
              {(mults.length ? mults : [f.mult || 0]).map(m => <option key={m} value={m}>×{m}</option>)}</select></Field>}
          {!dig && <><Field label="Take profit"><Num value={f.tp} min={0.1} step={0.5} onChange={set("tp")} /></Field>
            <Field label="Stop loss"><Num value={f.sl} min={0.1} step={0.5} onChange={set("sl")} /></Field></>}
        </div>
        <p className="muted dk-small">{!f.sym ? "Tap Load on a scanner row, or choose a market." : dig
          ? <>A win pays about +{money(f.stake * (pk - 1), cur)}; a loss costs {money(f.stake, cur)}. At 50/50 that averages {money(f.stake * (pk / 2 - 1), cur)} per trade.</>
          : <>You can lose at most {money(Math.min(f.sl, f.stake), cur)} per trade; it closes itself at +{money(f.tp, cur)}.</>}</p>
        <button className="dk-limits" onClick={() => setLimits(true)}>
          <span><small>Target</small><b className="up">+{money(f.target, cur)}</b></span><span><small>Loss limit</small><b className="down">−{money(f.maxLoss, cur)}</b></span>
          <span><small>Max trades</small><b>{f.maxTrades}</b></span><Icon name="chevron" size={18} /></button>
        <Toggle label="Follow the scanner" hint="Auto uses the scanner's top pick for every trade" checked={f.follow} onChange={set("follow")} />
        {dt.startedAt > 0 && <>
          <div className="dk-tgt" aria-hidden="true"><i className={s.pl < 0 ? "neg" : ""} style={{ left: (pctBar >= 0 ? 50 : 50 + pctBar) + "%", width: Math.abs(pctBar) + "%" }} /></div>
          <div className="dk-stats4"><Stat label="Session P/L" value={(s.pl > 0 ? "+" : "") + money(s.pl, cur)} tone={s.pl > 0 ? "up" : s.pl < 0 ? "down" : ""} /><Stat label="Trades" value={s.n} /><Stat label="Won / lost" value={`${s.w} / ${s.l}`} /><Stat label="Win rate" value={s.w + s.l ? Math.round(100 * s.w / (s.w + s.l)) + "%" : "–"} /></div>
        </>}
        <div className="dk-btnrow">
          <Btn block disabled={busy || dt.running} onClick={async () => { if (dt.trades.some(t => t.status === "open" && t.type === "digits")) return; setBusy(true); try { await dtPlace(f.sym, f.side); } finally { setBusy(false); } }}>{busy ? "Placing…" : "Place one trade"}</Btn>
          <Btn block kind={dt.running ? "danger" : "primary"} icon={dt.running ? "close" : "bolt"} onClick={() => dt.running ? dtStop("Stopped by you.") : dtStart()}>{dt.running ? "Stop auto" : "Start auto"}</Btn>
        </div>
        {dt.feed.length > 0 && <div className="dk-feed">{dt.feed.slice(0, 8).map((x, i) => <div key={i} className={x.cls ? "is-" + x.cls : ""}><b>{x.t}</b> {x.msg}</div>)}</div>}
      </Card></div>

      <Card title="Trades" action={openN > 0 && <small className="muted">{openN} open</small>}>
        {!recent.length ? <Empty icon="list" title="No trades yet" /> :
          <div className="dk-rows">{recent.map(t => (
            <div key={t.id} className="dk-row">
              <Pill tone={t.side === "even" || t.side === "up" ? "buy" : "sell"}>{t.side.toUpperCase()}</Pill>
              <span className="dk-grow"><b>{dsName(t.sym)}</b><small>{new Date(t.created).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · {t.mode} · {money(t.stake, t.cur)}{t.mult ? ` × ${t.mult}` : ""} · {t.status === "open" ? (t.type === "digits" ? "waiting for ticks" : "open") : t.result}</small></span>
              <b className={t.pl > 0 ? "up" : t.pl < 0 ? "down" : ""}>{t.pl > 0 ? "+" : ""}{money(t.pl)}</b>
              {t.status === "open" && t.type === "mult" && <Btn small onClick={() => dtClose(t)}>Close</Btn>}
            </div>))}</div>}
      </Card>
      <LimitsSheet open={limits} onClose={() => setLimits(false)} />
    </div>
  );
}

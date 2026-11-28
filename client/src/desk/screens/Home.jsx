import { useBus, me } from "../core/store.js";
import { conn, symMap, live } from "../core/deriv.js";
import { watch, ana, dash, refreshDash, sigStats, fp, floatR } from "../core/engine.js";
import { sessState } from "../core/sessions.js";
import { dur, hm, pct } from "../core/util.js";
import { Card, Btn, Pill, Empty } from "../ui/kit.jsx";
import LeaseBar from "../ui/LeaseBar.jsx";

export function Gauge({ p }) {
  const pt = (f, r) => { const th = Math.PI * (1 - f); return [100 + r * Math.cos(th), 100 - r * Math.sin(th)]; };
  const arc = (a, b, col) => { const [x1, y1] = pt(a, 80), [x2, y2] = pt(b, 80); return <path d={`M${x1} ${y1} A80 80 0 0 1 ${x2} ${y2}`} stroke={col} strokeWidth="14" fill="none" strokeLinecap="round" />; };
  const [nx, ny] = pt(p / 100, 62);
  return (
    <svg viewBox="0 0 200 112" className="dk-gauge" aria-hidden="true">
      {arc(0.02, 0.38, "var(--down)")}{arc(0.42, 0.58, "var(--line-2)")}{arc(0.62, 0.98, "var(--up)")}
      <line x1="100" y1="100" x2={nx} y2={ny} stroke="var(--paper)" strokeWidth="4" strokeLinecap="round" /><circle cx="100" cy="100" r="7" fill="var(--paper)" />
    </svg>
  );
}
export function Spark({ v, up }) {
  if (!v || v.length < 2) return null;
  const mn = Math.min(...v), mx = Math.max(...v), w = 64, h = 24;
  const d = v.map((x, i) => `${(i / (v.length - 1)) * w},${h - ((x - mn) / (mx - mn || 1)) * h}`).join(" ");
  return <svg width={w} height={h} className="dk-spark" aria-hidden="true"><polyline points={d} fill="none" stroke={up ? "var(--up)" : "var(--down)"} strokeWidth="1.6" /></svg>;
}

/* Sydney / Tokyo / London / New York: open now, time left, or next open. Shared with the subscriber dashboard. */
export function Sessions() {
  const now = Date.now(), sess = sessState(now), open = sess.filter(s => s.cur);
  return (
    <Card title="Trading sessions" action={<small className="muted">{open.length ? open.map(s => s.name).join(" + ") + " open" : "All closed"}</small>}>
      <div className="dk-sess">{sess.map(s => (
        <div key={s.id} className={`dk-sess-i ${s.cur ? "is-on" : ""}`}><b>{s.name}</b>
          <span>{s.cur ? `Open · ${dur(s.cur.close - now)} left` : s.next ? `Opens ${new Date(s.next.open).toDateString() === new Date().toDateString() ? "" : new Date(s.next.open).toLocaleDateString([], { weekday: "short" }) + " "}${hm(s.next.open)}` : "Closed"}</span></div>
      ))}</div>
    </Card>
  );
}

export default function Home({ go, top }) {
  useBus("dash", "signals", "conn", "symbols", "tick", "lease");
  const A = watch.map(s => ana[s]).filter(Boolean), st = sigStats();
  const m = A.length ? Math.round(A.reduce((s, a) => s + a.pct, 0) / A.length) : null;
  const h = new Date().getHours(), hi = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return (
    <div className="dk-screen">
      <div className="dk-hello"><div><small>{hi},</small><h2>{me.name || "Admin"}</h2></div>
        <span className={`dk-live is-${conn.state}`}><i />{conn.text}</span></div>
      <LeaseBar />
      {top}
      <div className="dk-tiles">
        <button type="button" className="dk-tile" onClick={() => go("signals")}><span>Open signals</span><b>{st.open.length}</b><small>{st.open.length ? st.open.slice(0, 2).map(s => (s.dir > 0 ? "Buy " : "Sell ") + s.name).join(", ") : "None right now"}</small></button>
        <button type="button" className="dk-tile" onClick={() => go("review")}><span>Signal results</span><b className={st.net > 0 ? "up" : st.net < 0 ? "down" : ""}>{st.net > 0 ? "+" : ""}{st.net.toFixed(1)}R</b><small>{st.cl.length ? `${st.w} won, ${st.l} lost` : "No closed signals yet"}</small></button>
      </div>

      <div className="dk-cols">
        <div className="dk-col">
          <Card title="Market mood" action={<Btn small kind="ghost" icon="refresh" onClick={refreshDash} disabled={dash.busy} aria-label="Refresh market mood">{dash.busy ? "Updating" : ""}</Btn>}>
            {m == null ? <Empty icon="chart" title={dash.busy ? "Reading the markets…" : "Waiting for market data"}>Mood combines EMA trend, RSI and MACD on the 15-minute, 1-hour and 4-hour charts of your watchlist.</Empty> : (
              <div className="dk-mood"><Gauge p={m} /><div><b className={m >= 55 ? "up" : m <= 45 ? "down" : ""}>{m}%</b><span>{m >= 55 ? "Bullish" : m <= 45 ? "Bearish" : "Mixed"}</span>
                <small>{A.filter(a => a.overall === "bull").length} up, {A.filter(a => a.overall === "bear").length} down, {A.filter(a => a.overall === "neutral").length} mixed</small></div></div>
            )}
          </Card>
          {st.open.length > 0 && <Card title="Live signals" action={<button type="button" className="link-btn" onClick={() => go("signals")}>See all</button>}>
            <div className="dk-rows">{st.open.slice(0, 4).map(s => { const R = floatR(s); return (
              <button type="button" key={s.id} className="dk-row" onClick={() => go("signals")}>
                <Pill tone={s.dir > 0 ? "buy" : "sell"}>{s.dir > 0 ? "BUY" : "SELL"}</Pill>
                <span className="dk-grow"><b>{s.name}</b><small>Entry {fp(s.sym, s.entry)}, SL {fp(s.sym, s.sl)}</small></span>
                <b className={R > 0 ? "up" : R < 0 ? "down" : ""}>{s.status === "pending" ? "limit" : (R > 0 ? "+" : "") + R.toFixed(2) + "R"}</b>
              </button>); })}</div>
          </Card>}
          <Sessions />
        </div>
        <div className="dk-col">
          <Card title="Watchlist">
            {!A.length ? <Empty icon="list" title="Loading your markets…" /> :
              <div className="dk-rows">{A.map(a => { const px = live[a.sym] ?? a.price, c = 100 * (px - a.ref) / a.ref; return (
                <div key={a.sym} className="dk-row">
                  <span className="dk-grow"><b>{symMap[a.sym]?.name || a.sym}</b><small>{a.overall === "bull" ? "Bullish" : a.overall === "bear" ? "Bearish" : "Mixed"} {a.pct}%, volatility {a.vol.toFixed(1)}×</small></span>
                  <Spark v={a.spark} up={c >= 0} />
                  <span className="dk-num"><b>{fp(a.sym, px)}</b><small className={c > 0 ? "up" : c < 0 ? "down" : ""}>{pct(c)}</small></span>
                </div>); })}</div>}
          </Card>
        </div>
      </div>
    </div>
  );
}

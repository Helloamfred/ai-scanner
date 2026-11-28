import { useState } from "react";
import { useBus, cfg, saveCfg, toast, sync } from "../core/store.js";
import { dacc, linkDeriv, unlinkDeriv, conn, askClaude } from "../core/deriv.js";
import { m5, m5State, saveM5, setOn, findChats, pickChat, checkTelegram, sendTest } from "../core/mt5.js";
import { pubCfg, setPubMode, pubState } from "../core/publish.js";
import { money } from "../core/util.js";
import { Card, Btn, Seg, Field, Toggle, Pill } from "../ui/kit.jsx";

function PublishCard() {
  useBus("pub", "lease");
  const lab = { auto: ["Automatic", "buy"], manual: ["Manual", "warn"], off: ["Off", ""] }[pubCfg.mode];
  return (
    <Card title="Publishing to subscribers" action={<Pill tone={lab[1]}>{lab[0]}</Pill>}>
      <p className="muted dk-small">Published signals appear on every subscriber's dashboard, post in the Telegram channel and Discord #signals, and create trade requests for subscribers who turned on auto-trading. Targets hit, stop moves and the result follow automatically.</p>
      <Seg full value={pubCfg.mode} onChange={setPubMode} label="Publishing mode" options={[["auto", "Automatic"], ["manual", "I approve each"], ["off", "Off"]]} />
      <p className="dk-small muted">{pubCfg.mode === "auto" ? "Every new signal from the scanner is published as soon as it's live (limit signals once they fill)." : pubCfg.mode === "manual" ? "Signals wait on the desk. Open one and press Publish to subscribers." : "Nothing is published. Use this while you test a new strategy."}</p>
      {!sync.leader && pubCfg.mode === "auto" && <p className="dk-banner">Automatic publishing runs on the device that runs auto-scan.</p>}
      {pubState.err && <p className="dk-err">Last update failed: {pubState.err}. It retries on its own.</p>}
    </Card>
  );
}

function SaveCard() {
  useBus("sync");
  return (
    <Card title="Desk storage" action={<Pill tone={sync.state === "error" ? "sell" : "buy"}>{sync.state === "error" ? "Not saved" : sync.state === "pending" ? "Saving…" : "Saved"}</Pill>}>
      <p className="muted dk-small">The strategy, stops and targets, markets, watchlist and signal book are saved on the server and shared by every admin device. Your Deriv token, Claude key and MT5 bot token are saved for your account only, encrypted.</p>
      {sync.err && <p className="dk-err">{sync.err}</p>}
    </Card>
  );
}

function DerivCard() {
  useBus("dacc", "conn");
  const [tok, setTok] = useState(cfg.derivToken), [app, setApp] = useState(cfg.derivAppId), [pat, setPat] = useState(cfg.derivPat);
  const st = { off: ["Not linked", ""], connecting: ["Connecting…", "warn"], on: ["Connected", "buy"], error: ["Not connected", "sell"] }[dacc.status];
  const connect = () => { Object.assign(cfg, { derivToken: tok.trim(), derivAppId: app.trim(), derivPat: pat.trim() }); if (/^pat_/.test(cfg.derivToken)) { cfg.derivPat = cfg.derivToken; cfg.derivToken = ""; cfg.derivMethod = "new"; setPat(cfg.derivPat); setTok(""); } saveCfg(); linkDeriv(); };
  return (
    <Card title="Deriv account" action={<Pill tone={st[1]}>{st[0]}</Pill>}>
      <p className="muted dk-small">Market data: {conn.detail}. Link an account to trade demo or real from Fast trader. Market data for the scanner needs no account. Use a token with Read and Trade access only, never Payments or Admin.</p>
      {dacc.status === "on" && <p className="dk-banner">Account <b>{dacc.info?.loginid}</b> · {dacc.info?.is_virtual ? "Demo" : "Real"} · {money(dacc.bal, dacc.cur)}</p>}
      {dacc.status === "error" && <p className="dk-err">{dacc.err}</p>}
      <Seg full value={cfg.derivMethod} onChange={v => { cfg.derivMethod = v; saveCfg(); }} options={[["new", "New Deriv API"], ["classic", "Classic token"]]} />
      {cfg.derivMethod === "new" ? <>
        <Field label="App ID" hint="From the app you registered on Deriv's developer site."><input value={app} onChange={e => setApp(e.target.value)} inputMode="numeric" /></Field>
        <Field label="Personal access token (pat_…)"><input type="password" value={pat} onChange={e => setPat(e.target.value)} autoComplete="off" /></Field>
        {dacc.accounts.length > 1 && <Field label="Account"><select value={cfg.derivAcctId} onChange={e => { cfg.derivAcctId = e.target.value; saveCfg(); linkDeriv(); }}>{dacc.accounts.map(a => <option key={a.id} value={a.id}>{a.id} · {a.demo ? "Demo" : "Real"} · {a.cur}</option>)}</select></Field>}
      </> : <Field label="API token"><input type="password" value={tok} onChange={e => setTok(e.target.value)} autoComplete="off" /></Field>}
      <Toggle label="Remember for my account" hint="Stored encrypted on the AI Scanner server, only for your admin account" checked={cfg.rememberToken} onChange={v => { cfg.rememberToken = v; Object.assign(cfg, { derivToken: tok.trim(), derivAppId: app.trim(), derivPat: pat.trim() }); saveCfg(); }} />
      <div className="dk-btnrow"><Btn kind="primary" block onClick={connect} disabled={dacc.status === "connecting"}>{dacc.status === "on" ? "Reconnect" : "Connect"}</Btn>{dacc.status !== "off" && <Btn block kind="ghost" onClick={() => { unlinkDeriv(); toast("Deriv account disconnected"); }}>Disconnect</Btn>}</div>
    </Card>
  );
}

function AiCard() {
  const [key, setKey] = useState(cfg.apiKey), [state, setState] = useState(cfg.apiKey ? "set" : "none");
  const test = async () => { cfg.apiKey = key.trim(); saveCfg(); if (!cfg.apiKey) { setState("none"); return; } setState("testing"); try { await askClaude("Reply with the single word: ok", 5); setState("ok"); toast("Claude is connected", "buy"); } catch (e) { setState("bad"); toast("The key didn't work: " + e.message, "sell"); } };
  const lab = { none: ["No key", ""], set: ["Saved", ""], testing: ["Testing…", "warn"], ok: ["Connected", "buy"], bad: ["Not working", "sell"] }[state];
  return (
    <Card title="Claude AI" action={<Pill tone={lab[1]}>{lab[0]}</Pill>}>
      <p className="muted dk-small">Optional. Powers the AI trade review and "Build rules with AI". Without a key the app uses its built-in rules. Get a key at console.anthropic.com.</p>
      <Field label="Anthropic API key"><input type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" placeholder="sk-ant-…" /></Field>
      <Toggle label="Remember for my account" hint="Stored encrypted on the AI Scanner server, only for your admin account" checked={cfg.rememberKey} onChange={v => { cfg.rememberKey = v; cfg.apiKey = key.trim(); saveCfg(); }} />
      <Btn block onClick={test}>Save and test</Btn>
    </Card>
  );
}

function Mt5Card() {
  useBus("m5");
  const [chats, setChats] = useState(null), [check, setCheck] = useState(null), [tok, setTok] = useState(m5.tgToken);
  const find = async () => { m5.tgToken = tok.trim(); saveM5(); setChats("…"); try { setChats(await findChats()); } catch (e) { setChats(e.message); } };
  const doCheck = async () => { m5.tgToken = tok.trim(); saveM5(); setCheck(["Checking…"]); try { setCheck(await checkTelegram()); } catch (e) { setCheck(["✗ " + e.message]); } };
  return (
    <Card title="Send signals to MT5" action={<Pill tone={!m5.on ? "" : m5State.err ? "sell" : "buy"}>{!m5.on ? "Off" : m5State.err ? "Problem" : "On"}</Pill>}>
      <p className="muted dk-small">Optional, for your own MT5 account. Subscribers get signals through the AI Scanner channels and their own linked brokers. New signals go to your Telegram bot; the <b>TradeDesk Signal Bridge</b> EA on MT5 reads them and places the trades within a second or two. You also get a readable message for each signal.</p>
      <Toggle label="Send signals to MT5" checked={m5.on} onChange={v => { m5.tgToken = tok.trim(); setOn(v); }} />
      <Field label="Bot token (from @BotFather)"><input type="password" value={tok} onChange={e => setTok(e.target.value)} onBlur={() => { m5.tgToken = tok.trim(); saveM5(); }} autoComplete="off" placeholder="123456789:AA…" /></Field>
      <Field label="Chat"><div className="dk-pwrow"><input value={m5.tgChat} onChange={e => { m5.tgChat = e.target.value.trim(); saveM5(); }} placeholder="Press Find" /><button type="button" className="link-btn" onClick={find}>Find</button></div></Field>
      {chats && (typeof chats === "string" ? <p className="muted dk-small">{chats === "…" ? "Looking…" : chats}</p> : !chats.length ? <p className="muted dk-small">No chats yet. Open your bot in Telegram, press Start, then Find again.</p>
        : <div className="dk-chips">{chats.map(c => <button key={c.id} type="button" className={`dk-chip ${m5.tgChat === c.id ? "is-on" : ""}`} onClick={async () => { try { await pickChat(c.id); toast(`Chat set: ${c.name}`, "buy"); setChats(null); } catch (e) { toast(e.message, "sell"); } }}>{c.name}</button>)}</div>)}
      <Toggle label="Readable message for each signal" checked={m5.pretty} onChange={v => { m5.pretty = v; saveM5(); }} />
      <Toggle label="Include limit-order signals" checked={m5.lim} onChange={v => { m5.lim = v; saveM5(); }} />
      <Field label="MT5 symbol names, if your broker's differ" hint="One per line, e.g. frxXAUUSD=XAUUSD.m"><textarea rows={2} value={m5.map} onChange={e => { m5.map = e.target.value; saveM5(); }} /></Field>
      <div className="dk-btnrow"><Btn block onClick={doCheck}>Check connection</Btn><Btn block kind="primary" icon="send" onClick={sendTest}>Send a test</Btn></div>
      {check && <ul className="dk-checklist">{check.map((x, i) => <li key={i} className={x.startsWith("✗") ? "down" : ""}>{x.startsWith("✗") ? x : "✓ " + x}</li>)}</ul>}
      {m5State.err && <p className="dk-err">{m5State.err}</p>}
      {m5State.feed.length > 0 && <div className="dk-feed">{m5State.feed.slice(0, 6).map((f, i) => <div key={i} className={f.cls ? "is-" + f.cls : ""}><b>{new Date(f.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b> {f.msg}</div>)}</div>}
      <details className="dk-howto"><summary>Set up in 3 minutes</summary><ol>
        <li>In Telegram, open <b>@BotFather</b>, send <code>/newbot</code>, and copy the token into the box above.</li>
        <li>Open your new bot and press <b>Start</b>, then press <b>Find</b> here and tap your name.</li>
        <li>In MT5 on a Windows PC: Tools → Options → Expert Advisors → allow WebRequest for <code>https://api.telegram.org</code>. Attach the EA, set Connection to Telegram bot, and paste the same token and chat.</li>
        <li>Turn on "Send signals to MT5" and press <b>Send a test</b>. Your bot replies "MT5 test received".</li>
      </ol></details>
    </Card>
  );
}


export default function Settings() {
  useBus("cfg");
  const set = (k, v) => { cfg[k] = v; saveCfg(); };
  return (
    <div className="dk-screen">
      <div className="dk-cols">
        <div className="dk-col">
          <PublishCard />
          <Card title="Alerts on this desk">
            <Toggle label="Sound for new signals" checked={cfg.soundSignal} onChange={v => set("soundSignal", v)} />
            <Toggle label="Sound when targets or stops hit" checked={cfg.soundHits} onChange={v => set("soundHits", v)} />
          </Card>
          <DerivCard />
          <AiCard />
          <SaveCard />
        </div>
        <div className="dk-col">
          <Mt5Card />
        </div>
      </div>
      <p className="dk-fine">Trading involves risk; past results don't guarantee future ones.</p>
    </div>
  );
}

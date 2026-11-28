/* Send signals to MT5 through a Telegram bot. Same message format as before, so the
   TradeDesk_Signal_Bridge EA (v1.30+) works unchanged: the app keeps one pinned "TD-BRIDGE"
   message with the latest event lines, and the EA reads it every second. */
import { load, save, emit, toast } from "./store.js";
import { live } from "./deriv.js";
import { signals, fp } from "./engine.js";

export let m5 = {};
export const m5State = { err: "", wait: 0, feed: [] };
let sent = {}, seq = 0, lines = [], prev = 0, timer = null, busy = false, dirty = false;
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36).padStart(7, "0").slice(-7); };
const clean = s => String(s ?? "").replace(/[^\w .()/+-]/g, "").slice(0, 40);
const num = v => (isFinite(+v) && +v ? String(+(+v).toPrecision(12)) : "0");
function mapSym(sym) { for (const ln of String(m5.map || "").split(/[\n;]/)) { const [k, v] = ln.split("=").map(x => (x || "").trim()); if (k && v && k === sym) return v; } return sym; }
export function saveM5() { save("dtd_m5", m5); emit("m5"); }
function log(msg, cls) { m5State.feed.unshift({ t: Date.now(), msg, cls }); m5State.feed = m5State.feed.slice(0, 30); emit("m5"); }

async function api(method, params) {
  const tok = (m5.tgToken || "").trim(); if (!tok) throw new Error("add your bot token first");
  const fd = new URLSearchParams(); for (const k in params) if (params[k] != null) fd.append(k, String(params[k]));
  let r; try { r = await fetch(`https://api.telegram.org/bot${tok}/${method}`, { method: "POST", body: fd }); }
  catch (e) { throw new Error("can't reach Telegram (no internet, or Telegram is blocked on this network)"); }
  const j = await r.json().catch(() => ({}));
  if (!j.ok) {
    const d = j.description || "";
    const e = new Error(j.error_code === 401 ? "the bot token is wrong. Copy it again from @BotFather" : j.error_code === 429 ? `Telegram asks to slow down (wait ${j.parameters?.retry_after || 5}s)` : /chat not found/i.test(d) ? "chat not found: press Start in your bot, then Find my chat" : /not enough rights|administrator/i.test(d) ? "the bot needs admin rights in the channel (post, edit, delete)" : /blocked by the user/i.test(d) ? "you blocked the bot: open it in Telegram and press Restart" : d || "Telegram error");
    e.retry = j.parameters?.retry_after; throw e;
  }
  return j.result;
}
function emitLine(type, o) {
  seq++; save("dtd_m5_seq", seq);
  const line = ["E", m5.bid, seq, Date.now(), type, o.id, clean(mapSym(o.sym)), clean(o.name), o.dir, o.order || "-", num(o.entry), num(o.sl), num(o.tps?.[0]), num(o.tps?.[1]), num(o.tps?.[2]), num(o.ref), "signal"].join("|");
  lines.push(line); lines = lines.slice(-25); save("dtd_tg_lines", lines);
  dirty = true; clearTimeout(timer); timer = setTimeout(flush, 700);
  if (m5.pretty && type !== "TEST") post(pretty(type, o));
  log(type === "OPEN" ? `Sent ${o.dir > 0 ? "BUY" : "SELL"} ${o.name} · SL ${fp(o.sym, o.sl)}` : type === "MOVE" ? `Sent stop move: ${o.name} → ${fp(o.sym, o.sl)}` : type === "CLOSE" ? `Sent close: ${o.name}` : "Sent a test message");
}
async function flush() {
  if (busy) { timer = setTimeout(flush, 500); return; }
  if (!dirty) return;
  busy = true; dirty = false;
  const chat = (m5.tgChat || "").trim();
  try {
    if (!chat) throw new Error("pick your chat first: press Find my chat");
    const msg = await api("sendMessage", { chat_id: chat, text: "TD-BRIDGE 1 - data for the MT5 EA, keep this pinned\n" + lines.join("\n"), disable_notification: true, disable_web_page_preview: true });
    await api("pinChatMessage", { chat_id: chat, message_id: msg.message_id, disable_notification: true });
    if (prev) api("deleteMessage", { chat_id: chat, message_id: prev }).catch(() => {});
    prev = msg.message_id; save("dtd_tg_prev", prev); m5State.err = ""; m5State.wait = 0;
  } catch (e) {
    m5State.err = e.message;
    if (e.retry) { m5State.wait = e.retry; dirty = true; timer = setTimeout(flush, (e.retry + 1) * 1000); }
    else if (!/token|chat|admin|blocked/i.test(e.message)) { dirty = true; timer = setTimeout(flush, 5000); }
    log("Telegram: " + e.message, "bad");
  } finally { busy = false; emit("m5"); }
}
function pretty(type, o) {
  const f = v => fp(o.sym, v), up = o.dir > 0;
  if (type === "OPEN") return `${up ? "🟢 BUY" : "🔴 SELL"} ${o.name}${o.order === "LMT" ? " (limit)" : ""}\nEntry: ${f(o.entry)}\nSL: ${f(o.sl)}${o.tps?.[0] ? `\nTP1: ${f(o.tps[0])}` : ""}${o.tps?.[1] ? `\nTP2: ${f(o.tps[1])}` : ""}${o.tps?.[2] ? `\nTP3: ${f(o.tps[2])}` : ""}`;
  if (type === "MOVE") return `🔒 ${o.name}: stop moved to ${f(o.sl)}`;
  if (type === "CLOSE") return `⚪ ${o.name}: closed by the app`;
  return "";
}
let postQ = Promise.resolve();
function post(text) {
  if (!text || !m5.tgChat) return;
  postQ = postQ.then(async () => {
    for (let a = 0; a < 4; a++) {
      try { await api("sendMessage", { chat_id: m5.tgChat.trim(), text }); return; }
      catch (e) { if (e.retry) { await new Promise(z => setTimeout(z, (e.retry + 1) * 1000)); continue; } log("Telegram post: " + e.message, "bad"); return; }
    }
  });
}
export async function findChats() {
  const ups = await api("getUpdates", { limit: 100, allowed_updates: JSON.stringify(["message", "channel_post", "my_chat_member", "edited_channel_post"]) });
  const chats = new Map();
  for (const u of ups) { const c = (u.message || u.channel_post || u.edited_channel_post || u.my_chat_member)?.chat; if (c) chats.set(String(c.id), c.title || [c.first_name, c.last_name].filter(Boolean).join(" ") || c.username || String(c.id)); }
  return [...chats].map(([id, name]) => ({ id, name }));
}
export async function pickChat(id) { m5.tgChat = id; saveM5(); await api("sendMessage", { chat_id: id, text: "✅ Trade Desk is linked to this chat. Signals for MT5 will appear here." }); }
export async function checkTelegram() {
  const out = [];
  const me = await api("getMe", {}); out.push(`Bot token works: @${me.username}`);
  if (!m5.tgChat) { out.push("✗ No chat chosen yet: press Find my chat"); return out; }
  const c = await api("getChat", { chat_id: m5.tgChat }); out.push(`Chat found: ${c.title || c.first_name || c.id}`);
  const t = await api("sendMessage", { chat_id: m5.tgChat, text: "Connection check from Trade Desk", disable_notification: true });
  await api("pinChatMessage", { chat_id: m5.tgChat, message_id: t.message_id, disable_notification: true }); out.push("The bot can post and pin here");
  await api("deleteMessage", { chat_id: m5.tgChat, message_id: t.message_id }).catch(() => {});
  dirty = true; flush();
  return out;
}
export function sendTest() {
  if (!(m5.tgToken && m5.tgChat)) { toast("Add the bot token and choose your chat first.", "sell"); return; }
  if (!m5.bid) { m5.bid = Date.now(); saveM5(); }
  emitLine("TEST", { id: "test", sym: "-", name: "-", dir: 0 });
}
const sigObj = s => ({ id: hash("s:" + s.id), sym: s.sym, name: s.name, dir: s.dir, order: s.status === "pending" && !sent["s:" + s.id]?.at ? "LMT" : "MKT", entry: s.entry, sl: s.sl, tps: s.tps, ref: live[s.sym] ?? s.last ?? s.entry, created: s.created, closed: s.status === "closed" });
export function sendSignalNow(s) {
  if (!m5.on) { toast("Turn on “Send signals to MT5” in Settings first.", "sell"); return false; }
  if (s.status === "closed") return false;
  if (!m5.bid) { m5.bid = Date.now(); saveM5(); }
  const o = sigObj(s); if (s.status === "pending") o.order = "LMT";
  emitLine("OPEN", o); sent["s:" + s.id] = { sl: s.sl, closed: false, at: Date.now() }; save("dtd_m5_sent", sent);
  toast(`Sent ${s.name} to MT5`, "buy"); return true;
}
export function setOn(on) {
  m5.on = on; if (on) { m5.since = Date.now(); m5.bid = Date.now(); log("Sending is on. New signals from now on go to MT5 through Telegram.", "ok"); } else log("Sending is off.");
  saveM5();
}
function sync() {
  if (!m5.on) return; let ch = false;
  for (const s of signals) {
    const key = "s:" + s.id, o = sigObj(s); let st = sent[key];
    if (!st) { if (o.closed || o.created < m5.since) continue; if (o.order === "LMT" && !m5.lim) { sent[key] = { skip: 1 }; ch = true; continue; } emitLine("OPEN", o); sent[key] = { sl: o.sl, closed: false, at: Date.now() }; ch = true; continue; }
    if (st.skip || st.closed) continue;
    if (!o.closed && Math.abs(o.sl - st.sl) > 1e-9) { emitLine("MOVE", o); st.sl = o.sl; ch = true; }
    if (o.closed) { emitLine("CLOSE", o); st.closed = true; ch = true; }
  }
  if (ch) { const ks = Object.keys(sent); if (ks.length > 400) ks.slice(0, ks.length - 400).forEach(k => delete sent[k]); save("dtd_m5_sent", sent); }
}
export function initM5() {
  m5 = Object.assign({ on: false, tgToken: "", tgChat: "", pretty: true, lim: true, map: "", since: 0, bid: 0 }, load("dtd_m5", {}));
  sent = load("dtd_m5_sent", {}); seq = load("dtd_m5_seq", 0); lines = load("dtd_tg_lines", []); prev = load("dtd_tg_prev", 0);
  setInterval(sync, 1000);
}

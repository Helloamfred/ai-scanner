/* Desk storage, settings, toasts and a tiny change bus for React.
   Replaces Trade Desk's on-phone encrypted profiles: the desk now saves to the AI Scanner server
   (GET/PUT /api/admin/desk/state), so every admin device sees the same strategy and signal book,
   and personal secrets (Deriv token, Claude key, MT5 bot) are encrypted on the server. */
import { useSyncExternalStore } from "react";

/* ---------- change bus: engine code calls emit("signals"), screens call useBus("signals") ---------- */
const ver = {};
const subs = new Set();
let queued = false;
export function emit(...topics) {
  topics.forEach(t => (ver[t] = (ver[t] || 0) + 1));
  if (queued) return;
  queued = true;
  (typeof requestAnimationFrame === "function" ? requestAnimationFrame : setTimeout)(() => {
    queued = false;
    subs.forEach(f => f());
  });
}
const subscribe = f => { subs.add(f); return () => subs.delete(f); };
export function useBus(...topics) {
  return useSyncExternalStore(subscribe, () => topics.map(t => ver[t] || 0).join(","));
}

/* ---------- toasts ---------- */
export let toasts = [];
export function toast(msg, kind = "") {
  const id = Math.random().toString(36).slice(2);
  toasts = [{ id, msg, kind }, ...toasts].slice(0, 3);
  emit("toast");
  setTimeout(() => { toasts = toasts.filter(t => t.id !== id); emit("toast"); }, 4500);
}

/* ---------- device-wide small values (this browser only) ---------- */
const LS = {
  get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
  del: k => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
};
export const device = { get: LS.get, set: LS.set, del: LS.del };

/* ---------- server-backed state ---------- */
let data = {};
let online = false;           // true once hydrate() loaded the admin's desk state
const dirty = new Set();
let timer = null, saving = false;
export const sync = { state: "idle", err: "", at: 0, leader: false };
/* Only the device holding the auto-scan lease writes the shared signal book; others read it. */
const LEADER_ONLY = new Set(["dtd_signals"]);

async function api(method, body) {
  const r = await fetch("/api/admin/desk/state", {
    method, credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || "Couldn't reach the server (" + r.status + ")");
  return j;
}
export async function hydrate() {
  const j = await api("GET");
  data = { ...(j.global || {}), ...(j.mine || {}) };
  online = true; sync.at = Date.now(); emit("sync");
}
/* Pull the shared signal book written by the lead device. */
export async function pullShared(keys) {
  const j = await api("GET");
  const out = {};
  for (const k of keys) { out[k] = j.global?.[k]; if (out[k] !== undefined) data[k] = out[k]; }
  return out;
}
async function flushNow() {
  if (saving || !dirty.size) return;
  saving = true;
  const keys = [...dirty]; dirty.clear();
  const values = Object.fromEntries(keys.map(k => [k, data[k] ?? null]));
  try {
    await api("PUT", { values });
    Object.assign(sync, { state: "saved", err: "", at: Date.now() });
  } catch (e) {
    keys.forEach(k => dirty.add(k));
    Object.assign(sync, { state: "error", err: e.message });
    clearTimeout(timer); timer = setTimeout(flushNow, 10000);
  } finally { saving = false; emit("sync"); if (dirty.size && sync.state !== "error") schedule(); }
}
function schedule() { clearTimeout(timer); timer = setTimeout(flushNow, 1200); }
export function flush() { clearTimeout(timer); return flushNow(); }

export function load(k, d = null) {
  try { const v = data[k]; return v === undefined || v === null ? d : JSON.parse(JSON.stringify(v)); } catch (e) { return d; }
}
export function save(k, v) {
  try { data[k] = JSON.parse(JSON.stringify(v)); } catch (e) { return; }
  if (!online) return;
  if (LEADER_ONLY.has(k) && !sync.leader) return;
  dirty.add(k); sync.state = "pending"; schedule();
}
addEventListener("pagehide", () => { if (dirty.size) flushNow(); });

/* ---------- who's signed in (set by the admin console) ---------- */
export const me = { email: "", name: "" };
export function setMe(u) { me.email = u?.email || ""; me.name = (me.email.split("@")[0] || "").replace(/[._-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()); }

/* ---------- settings ---------- */
export let cfg = {
  soundSignal: true, soundHits: false, apiKey: "", rememberKey: true, derivToken: "", rememberToken: true,
  derivMethod: "new", derivAppId: "", derivPat: "", derivAcctId: "", autoScan: 5, closedOnly: true, openOnly: true,
};
export function initCfg() {
  cfg = Object.assign(cfg, load("dtd_cfg", {}));
  if (!cfg.rememberKey) cfg.apiKey = "";
  if (!cfg.rememberToken) { cfg.derivToken = ""; cfg.derivPat = ""; }
}
export function saveCfg() {
  const c = { ...cfg };
  if (!c.rememberKey) c.apiKey = "";
  if (!c.rememberToken) { c.derivToken = ""; c.derivPat = ""; }
  save("dtd_cfg", c);
  emit("cfg");
}

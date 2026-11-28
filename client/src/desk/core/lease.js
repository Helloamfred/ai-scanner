/* Auto-scan lease: one admin device at a time runs the automatic scan and owns the signal book,
   so a laptop and a phone both open on the desk never publish the same setup twice.
   The lease lasts 90 s and is renewed every 30 s; if the lead device closes, the next open one takes over. */
import { device, emit, sync, toast, pullShared } from "./store.js";
import { leaderStart, replaceSignals } from "./engine.js";

const KEY = "aiscan_desk_device";
export const lease = { holder: null, checked: false };
function deviceId() {
  let id = device.get(KEY);
  if (!id) { id = (crypto.randomUUID?.() || String(Math.random()).slice(2)) + ""; device.set(KEY, id); }
  return id;
}
export function deviceLabel() {
  const ua = navigator.userAgent;
  const b = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const o = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Linux";
  return `${b} on ${o}`;
}

async function call(body) {
  const r = await fetch("/api/admin/desk/lease", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId: deviceId(), label: deviceLabel(), ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || "lease failed");
  return j;
}

async function apply(j) {
  const was = sync.leader;
  sync.leader = !!j.mine; lease.holder = j.holder; lease.checked = true;
  if (sync.leader && !was) {
    // Start from the latest shared book, then catch up on anything that happened while no device was leading.
    try { const { dtd_signals } = await pullShared(["dtd_signals"]); if (dtd_signals) replaceSignals(dtd_signals); } catch (e) { /* keep local */ }
    leaderStart();
  }
  emit("lease");
}

let timer = null, pullT = null;
export async function startLease() {
  const tick = async () => { try { await apply(await call({})); } catch (e) { /* offline: keep the current role, retry */ } };
  await tick();
  clearInterval(timer); timer = setInterval(tick, 30000);
  // Followers refresh the shared signal book every 20 s.
  clearInterval(pullT);
  pullT = setInterval(async () => {
    if (sync.leader) return;
    try { const { dtd_signals } = await pullShared(["dtd_signals"]); if (dtd_signals) replaceSignals(dtd_signals); } catch (e) { /* retry next time */ }
  }, 20000);
  addEventListener("pagehide", () => { if (sync.leader) navigator.sendBeacon?.("/api/admin/desk/lease", new Blob([JSON.stringify({ deviceId: deviceId(), release: true })], { type: "application/json" })); });
}
export async function takeLease() {
  try { await apply(await call({ take: true })); toast("Auto-scan now runs on this device", "buy"); } catch (e) { toast(e.message, "sell"); }
}
export function stopLease() { clearInterval(timer); clearInterval(pullT); }

/* Trade Desk building blocks, drawn with the AI Scanner design system (panel, btn, pill, seg, switch, input). */
import { useEffect, useRef, useState } from "react";

/* ---------- icons (inline SVG, stroke = currentColor) ---------- */
const P = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  signals: "M4 18 9 12l4 4 7-9M15 7h5v5",
  fast: "M13 2 4 14h7l-1 8 9-12h-7z",
  review: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  scan: "M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z",
  lock: "M6 11h12v10H6zM8 11V8a4 4 0 0 1 8 0v3",
  shield: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z",
  chevron: "M9 6l6 6-6 6",
  back: "M15 6l-6 6 6 6",
  close: "M6 6l12 12M18 6 6 18",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  plus: "M12 5v14M5 12h14",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  clock: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  info: "M12 16v-5M12 8h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3",
  chart: "M3 3v18h18M7 15l4-4 3 3 5-6",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  logout: "M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l-5-5 5-5M5 12h11",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  coin: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v10M9 9.5c0-1 1.3-1.8 3-1.8s3 .8 3 1.8-1.3 1.7-3 1.7-3 .8-3 1.8 1.3 1.8 3 1.8 3-.8 3-1.8",
};
export function Icon({ name, size = 20, stroke = 2 }) {
  return (
    <svg className="dk-ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] || P.info} />
    </svg>
  );
}

export const Card = ({ title, action, children, className = "", tone }) => (
  <section className={`panel dk-card ${tone ? "dk-tone-" + tone : ""} ${className}`}>
    {(title || action) && <header className="dk-card-h"><h2>{title}</h2>{action}</header>}
    {children}
  </section>
);
const KIND = { primary: "btn-primary", ghost: "btn-ghost", danger: "dk-btn-danger", "": "btn-secondary" };
export const Btn = ({ kind = "", block, small, icon, children, className = "", ...p }) => (
  <button type="button" className={`btn ${KIND[kind] || "btn-secondary"} ${block ? "btn-block" : ""} ${small ? "btn-sm dk-btn-sm" : ""} ${className}`} {...p}>
    {icon && <Icon name={icon} size={small ? 16 : 18} />}{children != null && children !== "" && <span>{children}</span>}
  </button>
);
export function Seg({ value, options, onChange, full, label }) {
  return (
    <div className={`seg dk-seg ${full ? "dk-seg-full" : ""}`} role="tablist" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="tab" aria-selected={value === v} className={value === v ? "is-active" : ""} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}
export function Toggle({ checked, onChange, label, hint, disabled }) {
  return (
    <div className="dk-toggle">
      <span className="dk-toggle-text"><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <button type="button" role="switch" aria-checked={!!checked} aria-label={label} disabled={disabled} className={`switch ${checked ? "is-on" : ""}`} onClick={() => onChange(!checked)}><span /></button>
    </div>
  );
}
export function Field({ label, hint, children }) {
  return <label className="field dk-field"><span className="dk-fl">{label}</span>{children}{hint && <small className="field-hint">{hint}</small>}</label>;
}
export function Num({ value, onChange, step = 1, min, max, ...p }) {
  const [v, setV] = useState(String(value ?? ""));
  useEffect(() => { setV(String(value ?? "")); }, [value]);
  return (
    <input className="input" type="number" inputMode="decimal" step={step} min={min} max={max} value={v} {...p}
      onChange={e => setV(e.target.value)}
      onBlur={() => { let n = +v; if (!isFinite(n) || v === "") n = value; if (min != null) n = Math.max(min, n); if (max != null) n = Math.min(max, n); setV(String(n)); if (n !== value) onChange(n); }} />
  );
}
const TONE = { buy: "pill-up", sell: "pill-down", warn: "pill-amber-soft", gold: "dk-pill-gold", "": "" };
export const Pill = ({ tone = "", children }) => <span className={`pill dk-pill ${TONE[tone] ?? ""}`}>{children}</span>;
export const Empty = ({ icon = "info", title, children }) => (
  <div className="dk-empty"><span className="dk-empty-ic"><Icon name={icon} size={24} /></span><b>{title}</b>{children && <p>{children}</p>}</div>
);
export const Stat = ({ label, value, tone, sub }) => (
  <div className="dk-stat"><span>{label}</span><b className={tone || ""}>{value}</b>{sub && <small>{sub}</small>}</div>
);
/* Bottom sheet on phones, centred dialog on larger screens */
export function Sheet({ open, onClose, title, children }) {
  useEffect(() => {
    if (!open) return undefined;
    const k = e => e.key === "Escape" && onClose();
    addEventListener("keydown", k); document.body.classList.add("dk-noscroll");
    return () => { removeEventListener("keydown", k); document.body.classList.remove("dk-noscroll"); };
  }, [open]);
  if (!open) return null;
  return (
    <div className="dk-sheet-bg" onClick={onClose}>
      <div className="dk-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="dk-grab" />
        <header className="dk-sheet-h"><h3>{title}</h3><button type="button" className="dk-iconbtn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        <div className="dk-sheet-b">{children}</div>
      </div>
    </div>
  );
}
/* a confirm button: first tap arms it, second tap within 3 s does it */
export function SureBtn({ onConfirm, children, sure = "Tap again to confirm", ...p }) {
  const [armed, setArmed] = useState(false), t = useRef(0);
  return (
    <Btn {...p} onClick={() => { if (armed) { clearTimeout(t.current); setArmed(false); onConfirm(); } else { setArmed(true); t.current = setTimeout(() => setArmed(false), 3000); } }}>
      {armed ? sure : children}
    </Btn>
  );
}

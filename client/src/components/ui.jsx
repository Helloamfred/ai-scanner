import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BRAND } from '../content.js';
import Icon from './Icon.jsx';

export function Logo({ to = '/', size = 30 }) {
  return (
    <Link to={to} className="logo" aria-label={`${BRAND.name} home`}>
      <span className="logo-mark" style={{ width: size, height: size }}>
        <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M4 11V7a3 3 0 0 1 3-3h4M21 4h4a3 3 0 0 1 3 3v4M28 21v4a3 3 0 0 1-3 3h-4M11 28H7a3 3 0 0 1-3-3v-4" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M9 19l4-5 3.5 3L23 11" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="logo-word">{BRAND.name}</span>
    </Link>
  );
}

export function Spinner({ label, size = 'md' }) {
  return (
    <span className={`spinner spinner-${size}`} role="status" aria-live="polite">
      <span className="spinner-ring" aria-hidden="true" />
      {label && <span>{label}…</span>}
    </span>
  );
}

export function Alert({ children, tone = 'error', title }) {
  const ref = useRef(null);
  useEffect(() => {
    if (children && tone === 'error' && ref.current) ref.current.focus({ preventScroll: false });
  }, [children, tone]);
  if (!children) return null;
  return (
    <div ref={ref} tabIndex={-1} className={`alert alert-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon name={tone === 'error' ? 'alert' : tone === 'success' ? 'checkCircle' : 'shield'} size={18} />
      <div>
        {title && <strong className="alert-title">{title}</strong>}
        <span>{children}</span>
      </div>
    </div>
  );
}

export function Field({ id, label, aside, hint, error, ...inputProps }) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <div className="field-label">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <input id={id} className="input" aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy} {...inputProps} />
      {hint && !error && <p id={`${id}-hint`} className="field-hint">{hint}</p>}
      {error && (
        <p id={`${id}-error`} className="field-error">
          <Icon name="alert" size={15} /> {error}
        </p>
      )}
    </div>
  );
}

function strength(pw) {
  if (!pw) return { score: 0, label: '' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  if (pw.length < 8) score = 0;
  return { score, label: ['Too short', 'Weak', 'Okay', 'Good', 'Strong'][score] };
}

export function PasswordField({ id = 'password', label = 'Password', aside, hint, error, showStrength = false, value, ...inputProps }) {
  const [show, setShow] = useState(false);
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`, showStrength && `${id}-strength`].filter(Boolean).join(' ') || undefined;
  const s = strength(value);
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <div className="field-label">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <div className="input-wrap">
        <input
          id={id}
          className="input input-pad-right"
          type={show ? 'text' : 'password'}
          value={value}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          {...inputProps}
        />
        <button type="button" className="icon-btn" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
          <Icon name={show ? 'eyeOff' : 'eye'} size={20} />
        </button>
      </div>
      {showStrength && value ? (
        <div id={`${id}-strength`} className="strength" data-score={s.score}>
          <span className="strength-bar" aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <i key={n} className={n <= s.score ? 'on' : ''} />
            ))}
          </span>
          <span className="strength-label">{s.label}</span>
        </div>
      ) : null}
      {hint && !error && <p id={`${id}-hint`} className="field-hint">{hint}</p>}
      {error && (
        <p id={`${id}-error`} className="field-error">
          <Icon name="alert" size={15} /> {error}
        </p>
      )}
    </div>
  );
}

const FLOW = ['Account', 'Verify email', 'Plan & payment', 'Activate device', 'Get signals'];

/** Where the user is in sign-up → verify → pay → activate. */
export function Stepper({ current }) {
  return (
    <ol className="stepper" aria-label="Setup progress">
      {FLOW.map((label, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo';
        return (
          <li key={label} className={`step is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="step-dot">{state === 'done' ? <Icon name="check" size={14} strokeWidth={2.6} /> : i + 1}</span>
            <span className="step-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Centered card layout for verify / activate / blocked / reset pages. */
export function CardPage({ children, step, wide = false, onSignOut }) {
  return (
    <div className="flow-page gz">
      <header className="flow-header">
        <Logo />
        {onSignOut && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onSignOut}>
            <Icon name="logout" size={18} /> Sign out
          </button>
        )}
      </header>
      {step !== undefined && (
        <div className="flow-stepper">
          <Stepper current={step} />
        </div>
      )}
      <main className="flow-main">
        <div className={`panel flow-card ${wide ? 'is-wide' : ''}`}>{children}</div>
      </main>
    </div>
  );
}

/** Split layout for sign in / sign up: a loud brand panel and a friendly form card. */
export function AuthShell({ children, title, subtitle, points, tabs }) {
  return (
    <div className="auth gz">
      <aside className="auth-side">
        <Logo />
        <div className="auth-side-body">
          <p className="auth-side-title">
            Signals that <em>hit different.</em>
          </p>
          <div className="gz-stickers" aria-hidden="true">
            <span className="gz-st is-1"><small>XAU/USD</small><b>BUY · TP1 hit</b></span>
            <span className="gz-st is-2"><small>Telegram</small><b>New signal</b></span>
            <span className="gz-st is-3"><small>Your broker</small><b>Tap to trade</b></span>
            <span className="gz-st is-4"><small>2FA</small><b>Locked in</b></span>
          </div>
          <ul className="auth-points">
            {(points || [
              ['phone', 'Pay with M-Pesa, crypto or card'],
              ['shield', 'Email check on new browsers, plus optional 2FA'],
              ['send', 'Signals sent to your Telegram or Discord'],
            ]).map(([icon, text]) => (
              <li key={text}>
                <Icon name={icon} /> {text}
              </li>
            ))}
          </ul>
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-mobile-logo">
          <Logo />
        </div>
        <div className="auth-form">
          {tabs && (
            <nav className="auth-tabs" aria-label="Sign in or create an account">
              <Link to="/login" className={tabs === 'login' ? 'is-on' : ''} aria-current={tabs === 'login' ? 'page' : undefined}>Sign in</Link>
              <Link to="/signup" className={tabs === 'signup' ? 'is-on' : ''} aria-current={tabs === 'signup' ? 'page' : undefined}>Create account</Link>
            </nav>
          )}
          <div className="auth-head">
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

export function Divider({ children }) {
  return (
    <div className="divider" role="separator">
      <span>{children}</span>
    </div>
  );
}

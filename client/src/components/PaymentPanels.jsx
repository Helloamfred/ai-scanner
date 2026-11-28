import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { fmtKes, fmtUsd, PLAN_INFO } from '../format.js';
import Icon from './Icon.jsx';
import { Alert, Field, Spinner } from './ui.jsx';

const COIN_LABELS = {
  usdttrc20: { name: 'USDT', network: 'Tron (TRC-20)' },
  usdterc20: { name: 'USDT', network: 'Ethereum (ERC-20)' },
  usdtbsc: { name: 'USDT', network: 'BNB Smart Chain (BEP-20)' },
  usdcerc20: { name: 'USDC', network: 'Ethereum (ERC-20)' },
  btc: { name: 'Bitcoin', network: 'Bitcoin' },
  eth: { name: 'Ethereum', network: 'Ethereum' },
  ltc: { name: 'Litecoin', network: 'Litecoin' },
  sol: { name: 'Solana', network: 'Solana' },
  bnbbsc: { name: 'BNB', network: 'BNB Smart Chain' },
  trx: { name: 'TRON', network: 'Tron' },
};
export const coinLabel = (code) => COIN_LABELS[code] || { name: code.toUpperCase(), network: code.toUpperCase() };

/** Polls GET /billing/payments/:id until it's no longer pending. */
function usePaymentStatus(payment, intervalMs, onPaid) {
  const [current, setCurrent] = useState(payment);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;

  useEffect(() => {
    setCurrent(payment);
    if (!payment || payment.status !== 'pending') {
      if (payment?.status === 'paid') onPaidRef.current();
      return undefined;
    }
    let stopped = false;
    let timer;
    async function tick() {
      try {
        const { payment: next } = await api(`/billing/payments/${payment.id}`);
        if (stopped) return;
        setCurrent(next);
        if (next.status === 'paid') return onPaidRef.current();
        if (next.status !== 'pending') return;
      } catch {
        /* keep polling through network blips */
      }
      if (!stopped) timer = setTimeout(tick, intervalMs);
    }
    timer = setTimeout(tick, intervalMs);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [payment, intervalMs]);

  return current;
}

function CopyButton({ value, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      aria-live="polite"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          /* clipboard blocked: the text is still selectable */
        }
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} size={16} /> {copied ? 'Copied' : label}
    </button>
  );
}

function Waiting({ title, children }) {
  return (
    <div className="pay-wait">
      <Spinner size="lg" />
      <div className="stack-tight">
        <p className="strong">{title}</p>
        <p className="muted small">{children}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function CardPanel({ plan }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function pay() {
    setError('');
    setBusy(true);
    try {
      const { url } = await api('/billing/stripe/checkout', { method: 'POST', body: { plan } });
      window.location.assign(url);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <p className="muted">
        You'll enter your card on Stripe's secure page. Your plan renews {PLAN_INFO[plan].per} until you cancel, which you can do any time from Billing.
      </p>
      <Alert>{error}</Alert>
      <button type="button" className="btn btn-primary btn-lg btn-block" onClick={pay} disabled={busy}>
        <Icon name="lock" size={18} /> {busy ? 'Opening secure checkout…' : 'Continue to card payment'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
const MPESA_RESULTS = {
  1032: 'You cancelled the M-Pesa prompt. Send it again when you are ready.',
  1037: "The prompt timed out before a PIN was entered. Make sure your phone is on and unlocked, then try again.",
  1: 'Your M-Pesa balance is too low for this payment. Top up and try again.',
  2001: 'The M-Pesa PIN was wrong. Try again.',
  1025: "M-Pesa couldn't send the prompt. Try again.",
  1019: 'The payment request expired. Try again.',
  timeout: "M-Pesa didn't confirm in time. If money left your account, contact support with your M-Pesa message.",
  amount_mismatch: "The amount paid didn't match the plan price. Contact support with your M-Pesa message.",
};

export function MpesaPanel({ plan, price, onPaid }) {
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [payment, setPayment] = useState(null);
  const current = usePaymentStatus(payment, 3000, onPaid);

  async function send(e) {
    e.preventDefault();
    setError('');
    const digits = phone.replace(/[\s()-]/g, '');
    if (!/^(?:\+?254|0)?[17]\d{8}$/.test(digits)) {
      setPhoneError('Enter a Safaricom number like 0712 345 678.');
      return;
    }
    setPhoneError('');
    setBusy(true);
    try {
      const { payment: p } = await api('/billing/mpesa/stk', { method: 'POST', body: { plan, phone } });
      setPayment(p);
    } catch (err) {
      if (err.code === 'INVALID_PHONE') setPhoneError(err.message);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (current?.status === 'pending') {
    return (
      <Waiting title="Check your phone">
        We sent an M-Pesa prompt to {current.phone}. Enter your PIN to pay {fmtKes(current.amount)}. This page updates on its own.
      </Waiting>
    );
  }
  if (current?.status === 'paid') {
    return <Alert tone="success">Payment received{current.receipt ? `, receipt ${current.receipt}` : ''}. Unlocking your plan…</Alert>;
  }

  return (
    <form className="stack" onSubmit={send} noValidate>
      {current && (current.status === 'failed' || current.status === 'expired') && (
        <Alert>{MPESA_RESULTS[current.providerStatus] || "The M-Pesa payment didn't go through. Try again."}</Alert>
      )}
      <Field
        id="mpesa-phone"
        label="M-Pesa phone number"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="0712 345 678"
        value={phone}
        error={phoneError}
        hint="You'll get a prompt on this phone to enter your M-Pesa PIN."
        onChange={(e) => setPhone(e.target.value)}
      />
      <Alert>{error}</Alert>
      <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
        {busy ? 'Sending prompt…' : `Pay ${fmtKes(price)} with M-Pesa`}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
function useCountdown(until) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  if (!until) return null;
  const ms = new Date(until).getTime() - now;
  if (ms <= 0) return null;
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${m}:${String(s).padStart(2, '0')}`;
}

const CRYPTO_STATUS = {
  waiting: 'Waiting for your deposit',
  confirming: 'Deposit seen. Waiting for network confirmations',
  sending: 'Deposit confirmed. Finishing up',
  confirmed: 'Deposit confirmed. Finishing up',
};

export function CryptoPanel({ plan, price, currencies, onPaid }) {
  const [coin, setCoin] = useState(currencies[0] || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [payment, setPayment] = useState(null);
  const current = usePaymentStatus(payment, 10000, onPaid);
  const left = useCountdown(current?.status === 'pending' ? current.expiresAt : null);

  async function getAddress() {
    setError('');
    setBusy(true);
    try {
      const { payment: p } = await api('/billing/crypto/payment', { method: 'POST', body: { plan, currency: coin } });
      setPayment(p);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (current?.status === 'paid') return <Alert tone="success">Deposit confirmed. Unlocking your plan…</Alert>;

  if (current?.status === 'pending' && current.payAddress) {
    const c = coinLabel(current.payCurrency);
    return (
      <div className="stack">
        <div className="deposit">
          <div className="stack-tight">
            <span className="deposit-label">Send exactly</span>
            <div className="deposit-row">
              <span className="deposit-amount">
                {current.payAmount} {c.name}
              </span>
              <CopyButton value={current.payAmount} label="Copy amount" />
            </div>
          </div>
          <div className="stack-tight">
            <span className="deposit-label">To this {c.network} address</span>
            <div className="deposit-row">
              <code className="deposit-address">{current.payAddress}</code>
              <CopyButton value={current.payAddress} label="Copy address" />
            </div>
          </div>
        </div>

        <Alert tone="info">
          Send {c.name} on the {c.network} network only. Coins sent on another network or to an expired address can't be recovered.
        </Alert>

        {current.providerStatus === 'partially_paid' ? (
          <Alert title="Part of the payment arrived">
            We received {current.actuallyPaid} {c.name}. Send the rest to the same address to finish.
          </Alert>
        ) : (
          <Waiting title={CRYPTO_STATUS[current.providerStatus] || CRYPTO_STATUS.waiting}>
            This page updates on its own. Confirmations usually take a few minutes.
            {left ? ` This address is valid for ${left}.` : ''}
          </Waiting>
        )}
      </div>
    );
  }

  return (
    <div className="stack">
      {current?.status === 'expired' && <Alert>That deposit address expired. Get a new one below.</Alert>}
      {current?.status === 'failed' && <Alert>That deposit didn't go through. Get a new address and try again.</Alert>}
      <div className="field">
        <label htmlFor="coin">Coin and network</label>
        <select id="coin" className="input" value={coin} onChange={(e) => setCoin(e.target.value)}>
          {currencies.map((code) => {
            const c = coinLabel(code);
            return (
              <option key={code} value={code}>
                {c.name === c.network ? c.name : `${c.name} on ${c.network}`}
              </option>
            );
          })}
        </select>
      </div>
      <p className="muted small">You'll get a one-time address and the exact amount to send for {fmtUsd(price)}. Your plan unlocks once the deposit is confirmed.</p>
      <Alert>{error}</Alert>
      <button type="button" className="btn btn-primary btn-lg btn-block" onClick={getAddress} disabled={busy || !coin}>
        {busy ? 'Creating your address…' : 'Get deposit address'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function MockPanel({ plan, onPaid }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function pay() {
    setError('');
    setBusy(true);
    try {
      await api('/billing/mock/pay', { method: 'POST', body: { plan } });
      onPaid();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <Alert tone="info">Test mode. This unlocks the plan without taking any payment and is switched off in production.</Alert>
      <Alert>{error}</Alert>
      <button type="button" className="btn btn-primary btn-lg btn-block" onClick={pay} disabled={busy}>
        {busy ? 'Activating…' : `Activate ${PLAN_INFO[plan].name.toLowerCase()} plan (test)`}
      </button>
    </div>
  );
}

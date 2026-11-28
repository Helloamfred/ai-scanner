import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { PLAN_INFO } from '../format.js';
import Icon from '../components/Icon.jsx';
import { Alert, CardPage, Spinner } from '../components/ui.jsx';

function thisDeviceName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'this device';
  return `${browser} on ${os}`;
}

export default function Activate() {
  const { access, setAccess, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [timedOut, setTimedOut] = useState(false);
  const confirmed = useRef(false);
  const waitingForPayment = !access.subscription?.active;

  // Back from Stripe: confirm the checkout, then poll until the subscription shows as active.
  useEffect(() => {
    if (!waitingForPayment) return undefined;
    let cancelled = false;
    let tries = 0;
    const sessionId = params.get('session_id');
    async function poll() {
      if (!confirmed.current && sessionId) {
        confirmed.current = true;
        await api('/billing/stripe/confirm', { method: 'POST', body: { sessionId } }).catch(() => {});
      }
      const next = await refresh();
      if (cancelled || next.subscription?.active) return;
      tries += 1;
      if (tries >= 15) setTimedOut(true);
      else setTimeout(poll, 2000);
    }
    poll();
    return () => {
      cancelled = true;
    };
  }, [waitingForPayment, params, refresh]);

  async function activate() {
    setError('');
    setBusy(true);
    try {
      const next = await api('/devices/activate', { method: 'POST' });
      setAccess(next);
      navigate(`/${next.next}`, { replace: true });
    } catch (err) {
      if (err.code === 'DEVICE_LIMIT') {
        const next = await refresh();
        navigate(`/${next.next}`, { replace: true });
        return;
      }
      setError(err.message);
      setBusy(false);
    }
  }

  if (waitingForPayment) {
    return (
      <CardPage step={2} onSignOut={logout}>
        <h1>Confirming your payment</h1>
        {timedOut ? (
          <Alert>This is taking longer than usual. Refresh in a minute. If you were charged and the page still doesn't unlock, contact support.</Alert>
        ) : (
          <Spinner size="lg" label="Waiting for confirmation from the payment provider" />
        )}
      </CardPage>
    );
  }

  const plan = PLAN_INFO[access.subscription.plan];
  const until = access.subscription.currentPeriodEnd ? new Date(access.subscription.currentPeriodEnd).toLocaleDateString() : null;

  return (
    <CardPage step={3} onSignOut={logout}>
      <Alert tone="success" title="Payment confirmed">
        {plan ? `${plan.name} plan` : 'Your plan'} is active{until ? ` until ${until}` : ''}.
      </Alert>
      <div className="stack-tight">
        <h1>Activate this device</h1>
        <p className="muted">Your plan will be locked to the device below. This is the only phone or computer that can manage your subscription and signal channels.</p>
      </div>

      <div className="device-row">
        <span className="node-icon"><Icon name="device" size={22} /></span>
        <div>
          <div className="strong">This device</div>
          <div className="muted small">{thisDeviceName()}</div>
        </div>
      </div>

      <ul className="price-list">
        <li><Icon name="check" size={18} strokeWidth={2.2} /> Signing in anywhere else won't open your subscription</li>
        <li><Icon name="check" size={18} strokeWidth={2.2} /> New device later? Move your plan from that device</li>
      </ul>

      <label className="check">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>I understand my plan works on one device and can't be shared.</span>
      </label>

      <Alert>{error}</Alert>
      <button type="button" className="btn btn-primary btn-lg btn-block" onClick={activate} disabled={!agreed || busy}>
        {busy ? 'Activating…' : 'Activate and continue'}
      </button>
    </CardPage>
  );
}

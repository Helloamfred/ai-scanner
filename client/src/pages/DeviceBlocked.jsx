import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { deviceIcon } from '../format.js';
import Icon from '../components/Icon.jsx';
import { Alert, CardPage } from '../components/ui.jsx';

export default function DeviceBlocked() {
  const { access, setAccess, logout } = useAuth();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const other = access.device?.label || 'another device';

  async function switchHere() {
    setError('');
    setBusy(true);
    try {
      const next = await api('/devices/switch', { method: 'POST' });
      setAccess(next);
      navigate(`/${next.next}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <CardPage onSignOut={logout}>
      <span className="flow-icon is-danger"><Icon name="lock" size={28} /></span>
      <div className="stack-tight">
        <h1>Your plan is active on another device</h1>
        <p className="muted">
          It's locked to <span className="strong">{other}</span>, so your subscription can't be managed from here. Plans can't be shared between devices.
        </p>
      </div>

      <div className="device-row">
        <span className="node-icon"><Icon name={deviceIcon(other)} size={22} /></span>
        <div>
          <div className="strong">{other}</div>
          <div className="muted small">Currently active</div>
        </div>
      </div>

      <Alert>{error}</Alert>

      {confirming ? (
        <div className="stack">
          <Alert tone="info" title={`Move your plan here and sign out ${other}?`}>
            We'll email you to confirm the change. You can only move a few times each month.
          </Alert>
          <button type="button" className="btn btn-primary btn-lg btn-block" onClick={switchHere} disabled={busy}>
            {busy ? 'Moving your plan…' : 'Yes, move my plan here'}
          </button>
          <button type="button" className="btn btn-secondary btn-block" onClick={() => setConfirming(false)} disabled={busy}>
            Keep it on {other}
          </button>
        </div>
      ) : (
        <div className="stack">
          <button type="button" className="btn btn-primary btn-lg btn-block" onClick={() => setConfirming(true)}>
            Move my plan to this device
          </button>
          <button type="button" className="btn btn-secondary btn-block" onClick={logout}>
            Sign out
          </button>
        </div>
      )}

      <p className="muted small center">
        Don't recognize {other}?{' '}
        <button
          type="button"
          className="link-btn"
          onClick={async () => {
            await logout();
            navigate('/forgot-password');
          }}
        >
          Reset your password
        </button>
      </p>
    </CardPage>
  );
}

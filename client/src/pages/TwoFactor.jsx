import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import CodeInput from '../components/CodeInput.jsx';
import { Alert, CardPage } from '../components/ui.jsx';

/** Second step of sign-in: a code from the authenticator app, a text message, or a backup code. */
export default function TwoFactor() {
  const { access, setAccess, logout } = useAuth();
  const navigate = useNavigate();
  const methods = access?.pending?.methods || {};
  const options = [
    methods.totp && { id: 'totp', label: 'Authenticator app', icon: 'shield' },
    methods.sms && { id: 'sms', label: 'Text message', icon: 'phone' },
    methods.backup && { id: 'backup', label: 'Backup code', icon: 'key' },
  ].filter(Boolean);
  const [method, setMethod] = useState(options[0]?.id || 'totp');
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState('');
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [smsSent, setSmsSent] = useState(false);

  async function submit(value) {
    if (busy) return;
    setError('');
    const c = method === 'backup' ? backup.trim() : value ?? code;
    if (method !== 'backup' && !/^\d{6}$/.test(c)) return setError('Enter all 6 digits.');
    if (method === 'backup' && c.replace(/[^a-z0-9]/gi, '').length < 8) return setError('Backup codes look like ABCD-EFGH.');
    setBusy(true);
    try {
      const next = await api('/auth/two-factor', { method: 'POST', body: { method, code: c, remember } });
      setAccess(next);
      navigate(next.next === 'login' ? '/login' : `/${next.next}`, { replace: true });
    } catch (err) {
      if (err.code === 'TOO_MANY_ATTEMPTS') {
        await logout();
        navigate('/login?error=too_many', { replace: true });
        return;
      }
      setError(err.message);
      setCode('');
      setBusy(false);
    }
  }

  async function sendSms() {
    setError('');
    setNotice('');
    try {
      const r = await api('/auth/two-factor/sms', { method: 'POST' });
      setSmsSent(true);
      setNotice(`Code sent to ${r.phone}. It works for 10 minutes.`);
    } catch (err) {
      setError(err.message);
    }
  }

  const pick = (id) => {
    setMethod(id);
    setCode('');
    setError('');
    setNotice('');
  };

  return (
    <CardPage
      onSignOut={async () => {
        await logout();
        navigate('/login', { replace: true });
      }}
    >
      <div className="flow-icon" aria-hidden="true">
        <Icon name="lock" size={28} />
      </div>
      <h1>One more check</h1>
      <p className="flow-lead">Two-factor is on for {access?.pending?.email}. Prove it's you and you're in.</p>

      {options.length > 1 && (
        <div className="gz-seg" role="tablist" aria-label="How to get your code">
          {options.map((o) => (
            <button key={o.id} type="button" role="tab" aria-selected={method === o.id} className={method === o.id ? 'is-on' : ''} onClick={() => pick(o.id)}>
              <Icon name={o.icon} size={16} /> {o.label}
            </button>
          ))}
        </div>
      )}

      <Alert>{error}</Alert>
      <Alert tone="success">{notice}</Alert>

      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {method === 'totp' && (
          <>
            <p id="code-label" className="field-label">Open Google Authenticator, Authy or 1Password and type the 6-digit code for AI Scanner.</p>
            <CodeInput key="totp" value={code} onChange={setCode} onComplete={submit} invalid={Boolean(error)} />
          </>
        )}
        {method === 'sms' && (
          <>
            {!smsSent ? (
              <button type="button" className="btn btn-secondary btn-lg btn-block" onClick={sendSms}>
                <Icon name="phone" size={18} /> Text a code to {methods.phone}
              </button>
            ) : (
              <>
                <p id="code-label" className="field-label">Type the 6-digit code we texted you.</p>
                <CodeInput key="sms" value={code} onChange={setCode} onComplete={submit} invalid={Boolean(error)} />
                <button type="button" className="link-btn" onClick={sendSms}>Send another code</button>
              </>
            )}
          </>
        )}
        {method === 'backup' && (
          <label className="field">
            <span className="field-label">One of the backup codes you saved (each works once)</span>
            <input className="input mono" value={backup} onChange={(e) => setBackup(e.target.value)} placeholder="ABCD-EFGH" autoComplete="off" autoCapitalize="characters" autoFocus />
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>Trust this browser for 30 days</span>
        </label>
        {(method !== 'sms' || smsSent) && (
          <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
            {busy ? 'Checking…' : 'Verify and sign in'}
          </button>
        )}
      </form>
      <p className="flow-note">Lost your phone? Use a backup code, or contact support from the email on your account.</p>
    </CardPage>
  );
}

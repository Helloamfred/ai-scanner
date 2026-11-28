import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import { Alert, CardPage } from '../components/ui.jsx';
import CodeInput from '../components/CodeInput.jsx';

export default function Verify() {
  const { access, setAccess, logout } = useAuth();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(60);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function submit(value = code) {
    if (busy) return;
    setError('');
    setNotice('');
    if (!/^\d{6}$/.test(value)) return setError('Enter all 6 digits from the email.');
    setBusy(true);
    try {
      const next = await api('/auth/verify', { method: 'POST', body: { code: value } });
      setAccess(next);
      navigate(`/${next.next}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setCode('');
      setBusy(false);
    }
  }

  async function resend() {
    setError('');
    setNotice('');
    try {
      await api('/auth/resend-code', { method: 'POST' });
      setNotice(`We sent a new code to ${access.user.email}.`);
      setCooldown(60);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <CardPage step={1} onSignOut={logout}>
      <span className="flow-icon"><Icon name="mail" size={28} /></span>
      <div className="stack-tight">
        <h1>Check your email</h1>
        <p className="muted">
          Enter the 6-digit code we sent to <span className="strong">{access.user.email}</span>. It expires in 15 minutes.
        </p>
      </div>

      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        noValidate
      >
        <span id="code-label" className="sr-only">Verification code</span>
        <CodeInput value={code} onChange={setCode} onComplete={submit} invalid={Boolean(error)} describedBy={error ? 'code-error' : undefined} />
        {error && (
          <p id="code-error" className="field-error" role="alert">
            <Icon name="alert" size={15} /> {error}
          </p>
        )}
        <Alert tone="success">{notice}</Alert>
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy || code.length !== 6}>
          {busy ? 'Checking…' : 'Verify email'}
        </button>
      </form>

      <p className="muted small center">
        Didn't get it? Check spam, or{' '}
        <button type="button" className="link-btn" onClick={resend} disabled={cooldown > 0}>
          {cooldown > 0 ? `send a new code in ${cooldown}s` : 'send a new code'}
        </button>
      </p>
    </CardPage>
  );
}

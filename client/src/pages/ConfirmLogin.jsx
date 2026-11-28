import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import CodeInput from '../components/CodeInput.jsx';
import { Alert, CardPage } from '../components/ui.jsx';

/**
 * After Google / Facebook / Apple on a new browser: the account is connected, and we emailed a
 * one-tap confirmation. Tapping the email's button (on any device) or typing its code finishes sign-in.
 * This page checks every few seconds, so tapping the link on a phone moves this tab on by itself.
 */
export default function ConfirmLogin() {
  const { access, setAccess, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(30);
  const email = access?.pending?.email;

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  // Confirmed from another device? Move on.
  useEffect(() => {
    const t = setInterval(async () => {
      const a = await refresh();
      if (a.next !== 'confirm-login') navigate(a.next === 'login' ? '/login' : `/${a.next}`, { replace: true });
    }, 3000);
    return () => clearInterval(t);
  }, [refresh, navigate]);

  async function submit(value = code) {
    if (busy) return;
    setError('');
    if (!/^\d{6}$/.test(value)) return setError('Enter all 6 digits from the email.');
    setBusy(true);
    try {
      const next = await api('/auth/confirm-login', { method: 'POST', body: { code: value } });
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
      await api('/auth/confirm-login/resend', { method: 'POST' });
      setNotice(`Sent again to ${email}.`);
      setCooldown(30);
    } catch (err) {
      setError(err.message);
    }
  }

  async function cancel() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <CardPage onSignOut={cancel}>
      <div className="flow-icon" aria-hidden="true">
        <Icon name="mail" size={28} />
      </div>
      <h1>Check your inbox</h1>
      <p className="flow-lead">
        Your account is connected. To keep it yours, we sent a sign-in confirmation to <strong>{email}</strong>. Tap the
        button in the email, on any device, and this page continues by itself.
      </p>
      <div className="gz-wait" role="status">
        <span className="gz-wait-dot" aria-hidden="true" /> Waiting for you to confirm…
      </div>
      <Alert>{error}</Alert>
      <Alert tone="success">{notice}</Alert>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p id="code-label" className="field-label">Or type the 6-digit code from the email</p>
        <CodeInput value={code} onChange={setCode} onComplete={submit} invalid={Boolean(error)} autoFocus={false} />
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy || code.length !== 6}>
          {busy ? 'Checking…' : 'Confirm sign-in'}
        </button>
      </form>
      <div className="flow-foot">
        <button type="button" className="link-btn" onClick={resend} disabled={cooldown > 0}>
          {cooldown > 0 ? `Send again in ${cooldown}s` : 'Send the email again'}
        </button>
        <button type="button" className="link-btn" onClick={cancel}>
          Not you? Cancel
        </button>
      </div>
      <p className="flow-note">Didn't get it? Look in spam or promotions. This browser is remembered for 30 days once you confirm.</p>
    </CardPage>
  );
}

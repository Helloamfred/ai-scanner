import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import { Alert, CardPage, PasswordField } from '../components/ui.jsx';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const { setAccess } = useAuth();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(token ? '' : 'This reset link is incomplete. Open the link from the email again, or ask for a new one.');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setFormError('');
    const errs = {};
    if (password.length < 8) errs.password = 'Use at least 8 characters.';
    if (confirm !== password) errs.confirm = "This doesn't match the password above.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password } });
      setAccess({ user: null, next: 'login' }); // every session was signed out
      setDone(true);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <CardPage>
        <span className="flow-icon is-ok"><Icon name="checkCircle" size={28} /></span>
        <div className="stack-tight">
          <h1>Password changed</h1>
          <p className="muted">For your safety we signed you out on every device. Sign in with your new password.</p>
        </div>
        <Link to="/login" className="btn btn-primary btn-lg btn-block">Sign in</Link>
      </CardPage>
    );
  }

  return (
    <CardPage>
      <span className="flow-icon"><Icon name="key" size={28} /></span>
      <h1>Choose a new password</h1>
      <Alert>{formError}</Alert>
      <form className="stack" onSubmit={onSubmit} noValidate>
        <PasswordField label="New password" autoComplete="new-password" value={password} error={errors.password} showStrength onChange={(e) => setPassword(e.target.value)} />
        <PasswordField id="confirm" label="Confirm new password" autoComplete="new-password" value={confirm} error={errors.confirm} onChange={(e) => setConfirm(e.target.value)} />
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || !token}>
          {busy ? 'Saving…' : 'Save new password'}
        </button>
      </form>
      <Link to="/forgot-password" className="center small">Get a new reset link</Link>
    </CardPage>
  );
}

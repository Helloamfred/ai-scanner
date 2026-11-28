import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import Icon from '../components/Icon.jsx';
import { Alert, CardPage, Field } from '../components/ui.jsx';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setError('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setError('Enter your email address, like name@example.com.');
    setBusy(true);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <CardPage>
      <span className="flow-icon"><Icon name="key" size={28} /></span>
      <div className="stack-tight">
        <h1>{sent ? 'Check your email' : 'Reset your password'}</h1>
        <p className="muted">
          {sent
            ? `If ${email} has an account, we've sent a link to reset the password. It expires in 1 hour.`
            : "Enter the email you signed up with and we'll send you a reset link."}
        </p>
      </div>
      {!sent && (
        <form className="stack" onSubmit={onSubmit} noValidate>
          <Field id="email" label="Email" type="email" autoComplete="email" value={email} error={error} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
      {sent && <Alert tone="info">Didn't arrive in a few minutes? Check spam, or try again with another email.</Alert>}
      <Link to="/login" className="center small">Back to sign in</Link>
    </CardPage>
  );
}

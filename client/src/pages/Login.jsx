import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, AuthShell, Field, PasswordField } from '../components/ui.jsx';
import SocialButtons from '../components/SocialButtons.jsx';
import DemoLogins from '../components/DemoLogins.jsx';

const OAUTH_ERRORS = {
  cancelled: 'Sign-in was cancelled. Choose a way to continue below.',
  state_mismatch: 'That sign-in link expired. Try again.',
  oauth_failed: "We couldn't finish signing you in with that provider. Try again or use your email.",
  no_email: "That account didn't share an email address. Use another option or sign in with email.",
  email_in_use: 'This email already has an account. Sign in with your email and password.',
  too_many: 'Too many wrong codes. Sign in again to get a fresh start.',
  provider_unavailable: "That sign-in option isn't available right now. Use your email instead.",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const ADMIN_POINTS = [
  ['scan', 'Run the scanner and publish signals'],
  ['user', 'Manage subscribers, plans and devices'],
  ['checkCircle', 'Approve reviews before they go live'],
];

export default function Login({ admin = false }) {
  const { setAccess, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(OAUTH_ERRORS[params.get('error')] || '');
  const [busy, setBusy] = useState(false);

  const validate = () => {
    const e = {};
    if (!EMAIL_RE.test(email.trim())) e.email = 'Enter your email address, like name@example.com.';
    if (!password) e.password = 'Enter your password.';
    return e;
  };

  async function onSubmit(ev) {
    ev.preventDefault();
    setFormError('');
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const access = await api('/auth/login', { method: 'POST', body: { email, password } });
      if (admin && access.user && access.user.role !== 'admin' && access.user?.emailVerified) {
        // A subscriber used the admin door: say so plainly instead of dropping them on their dashboard.
        await logout();
        setFormError("This account doesn't have admin access. Subscribers sign in on the regular sign-in page.");
        setBusy(false);
        return;
      }
      setAccess(access);
      navigate(`/${access.next}`, { replace: true });
    } catch (err) {
      setFormError(err.message);
      setBusy(false);
    }
  }

  return (
    <AuthShell
      tabs={admin ? undefined : 'login'}
      title={admin ? 'Admin sign-in' : 'Welcome back 👋'}
      subtitle={admin ? 'Opens the scanner desk, subscribers and reviews.' : 'Pick up where you left off: signals, trades and your plan.'}
      points={admin ? ADMIN_POINTS : undefined}
    >
      <Alert>{formError}</Alert>
      <DemoLogins admin={admin} onPick={(d) => { setEmail(d.email); setPassword(d.password); setErrors({}); setFormError(''); }} />
      {admin ? <Alert tone="info">Admin access is given to verified accounts listed on the server. Use the same email and password as on the site.</Alert> : <SocialButtons dividerText="or sign in with email" />}

      <form className="stack" onSubmit={onSubmit} noValidate>
        <Field
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@example.com"
          value={email}
          error={errors.email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => email && setErrors((x) => ({ ...x, email: validate().email }))}
        />
        <PasswordField
          autoComplete="current-password"
          value={password}
          error={errors.password}
          onChange={(e) => setPassword(e.target.value)}
          aside={<Link to="/forgot-password">Forgot password?</Link>}
        />
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>

      {admin ? (
        <p className="auth-foot">
          Not an admin? <Link to="/login">Subscriber sign-in</Link>
        </p>
      ) : (
        <p className="auth-foot">
          New here? <Link to="/welcome?next=/login">See how it works</Link>. Turned on two-factor? We'll ask for your code next.
        </p>
      )}
    </AuthShell>
  );
}

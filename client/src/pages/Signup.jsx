import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, AuthShell, Field, PasswordField } from '../components/ui.jsx';
import SocialButtons from '../components/SocialButtons.jsx';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function Signup() {
  const { setAccess } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = (f = form) => {
    const e = {};
    if (!EMAIL_RE.test(f.email.trim())) e.email = 'Enter your email address, like name@example.com.';
    if (f.password.length < 8) e.password = 'Use at least 8 characters.';
    if (f.confirm !== f.password) e.confirm = "This doesn't match the password above.";
    return e;
  };
  const checkField = (k) => () => {
    if (!form[k]) return;
    setErrors((x) => ({ ...x, [k]: validate()[k] }));
  };

  async function onSubmit(ev) {
    ev.preventDefault();
    setFormError('');
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const access = await api('/auth/signup', { method: 'POST', body: { email: form.email, password: form.password } });
      setAccess(access);
      navigate('/verify', { replace: true });
    } catch (err) {
      if (err.code === 'EMAIL_TAKEN') setErrors({ email: err.message });
      else setFormError(err.message);
      setBusy(false);
    }
  }

  return (
    <AuthShell tabs="signup" title="Create your account" subtitle="Takes about a minute. You'll confirm your email, then pick a plan.">
      <Alert>{formError}</Alert>
      <SocialButtons verb="Sign up" dividerText="or sign up with email" />

      <form className="stack" onSubmit={onSubmit} noValidate>
        <Field
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@example.com"
          value={form.email}
          error={errors.email}
          onChange={set('email')}
          onBlur={checkField('email')}
        />
        <PasswordField
          autoComplete="new-password"
          value={form.password}
          error={errors.password}
          hint="At least 8 characters. A longer phrase is stronger."
          showStrength
          onChange={set('password')}
          onBlur={checkField('password')}
        />
        <PasswordField
          id="confirm"
          label="Confirm password"
          autoComplete="new-password"
          value={form.confirm}
          error={errors.confirm}
          onChange={set('confirm')}
          onBlur={checkField('confirm')}
        />
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
        <p className="legal">
          By creating an account you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.
        </p>
      </form>

      <p className="auth-foot">
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
    </AuthShell>
  );
}

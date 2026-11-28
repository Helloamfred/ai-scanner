import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import { Alert, CardPage } from '../components/ui.jsx';

/**
 * Opened from the "Confirm sign-in" email. Confirming takes a button press (a POST), so email
 * link scanners that open every link can't sign anyone in.
 */
export default function LoginConfirm() {
  const [params] = useSearchParams();
  const token = params.get('t') || '';
  const { setAccess } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState('ready'); // ready | busy | elsewhere | error
  const [error, setError] = useState('');

  async function confirm() {
    setState('busy');
    try {
      const r = await api('/auth/confirm-login/link', { method: 'POST', body: { token } });
      if (r.confirmed && r.sameBrowser === false) return setState('elsewhere');
      setAccess(r);
      navigate(`/${r.next}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setState('error');
    }
  }

  if (state === 'elsewhere') {
    return (
      <CardPage>
        <div className="flow-icon" aria-hidden="true">
          <Icon name="checkCircle" size={28} />
        </div>
        <h1>You're confirmed ✨</h1>
        <p className="flow-lead">Go back to the tab or device where you started. It signs you in by itself within a few seconds.</p>
      </CardPage>
    );
  }

  return (
    <CardPage>
      <div className="flow-icon" aria-hidden="true">
        <Icon name="shield" size={28} />
      </div>
      <h1>Is this you signing in?</h1>
      <p className="flow-lead">Someone (hopefully you) just signed in to AI Scanner with Google, Facebook or Apple on a new browser.</p>
      <Alert>{error}</Alert>
      {!token && <Alert>This link is missing its code. Open it straight from the email.</Alert>}
      <button type="button" className="btn btn-primary btn-lg btn-block" onClick={confirm} disabled={!token || state === 'busy'}>
        {state === 'busy' ? 'Confirming…' : "Yes, it's me"}
      </button>
      <p className="flow-note">Not you? Ignore the email and nothing happens. Consider changing your Google or Facebook password.</p>
    </CardPage>
  );
}

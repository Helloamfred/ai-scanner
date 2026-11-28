import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Divider } from './ui.jsx';
import Icon from './Icon.jsx';

const PROVIDERS = [
  { id: 'google', label: 'Google', mark: 'G' },
  { id: 'facebook', label: 'Facebook', mark: 'f' },
  { id: 'apple', label: 'Apple', mark: 'A' },
];

// Full-page redirects to the server, which runs the OAuth flow and returns to the app.
// Providers you haven't configured are hidden in production and shown disabled in development.
// Before launch, swap these for each provider's official button artwork (see their brand guidelines).
export default function SocialButtons({ verb = 'Continue', dividerText }) {
  const [enabled, setEnabled] = useState(null);

  useEffect(() => {
    api('/auth/providers')
      .then((d) => setEnabled(d.providers || {}))
      .catch(() => setEnabled({}));
  }, []);

  const shown = PROVIDERS.filter((p) => !enabled || enabled[p.id] || import.meta.env.DEV);
  if (shown.length === 0) return null;

  return (
    <>
      <div className="social">
        {shown.map((p) =>
          enabled?.[p.id] ? (
            <a key={p.id} className={`btn btn-secondary btn-block social-btn is-${p.id}`} href={`/api/auth/oauth/${p.id}/start`}>
              <span className="social-ic" aria-hidden="true">{p.mark}</span>
              {verb} with {p.label}
            </a>
          ) : (
            <button key={p.id} type="button" className={`btn btn-secondary btn-block social-btn is-${p.id}`} disabled title={`${p.label} sign-in isn't set up yet`}>
              <span className="social-ic" aria-hidden="true">{p.mark}</span>
              {verb} with {p.label}
            </button>
          ),
        )}
        <p className="social-note">
          <Icon name="mail" size={18} />
          <span>One tap connects your account. On a new browser we email you a quick confirmation first, so nobody else can sign in as you.</span>
        </p>
      </div>
      {dividerText && <Divider>{dividerText}</Divider>}
    </>
  );
}

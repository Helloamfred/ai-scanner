import { Link } from 'react-router-dom';
import Icon from './Icon.jsx';

// The accounts made by `npm run seed:demo` on the server. Shown only when the client is built with
// VITE_DEMO_LOGINS=true (staging, demos), never on the live site by default.
export const DEMO_LOGINS = {
  admin: { label: 'Admin', email: 'admin@aiscanner.demo', password: 'AdminDemo#2026', to: '/admin/login', note: 'Scanner desk, subscribers, Markets & news keys' },
  user: { label: 'Subscriber', email: 'trader@aiscanner.demo', password: 'TraderDemo#2026', to: '/login', note: 'Yearly plan, signals, broker trades' },
};
export const demoLoginsOn = import.meta.env.VITE_DEMO_LOGINS === 'true';

/** "Demo accounts" box on the sign-in pages: tap one to fill the form. */
export default function DemoLogins({ admin, onPick }) {
  if (!demoLoginsOn) return null;
  const mine = admin ? DEMO_LOGINS.admin : DEMO_LOGINS.user;
  const other = admin ? DEMO_LOGINS.user : DEMO_LOGINS.admin;
  return (
    <section className="demo-logins" aria-labelledby="demo-h">
      <div className="demo-logins-h">
        <span className="kx-sticker">Demo</span>
        <h2 id="demo-h">Try it with a demo account</h2>
      </div>
      <button type="button" className="demo-login" onClick={() => onPick(mine)}>
        <span className="demo-login-ic" aria-hidden="true"><Icon name={admin ? 'shield' : 'user'} size={18} /></span>
        <span className="demo-login-body">
          <b>{mine.label}</b>
          <small className="mono">{mine.email}</small>
          <small className="mono">{mine.password}</small>
        </span>
        <span className="demo-login-go">Fill in</span>
      </button>
      <p className="demo-logins-foot">
        {other.label} demo: <span className="mono">{other.email}</span> / <span className="mono">{other.password}</span>{' '}
        <Link to={other.to}>{admin ? 'Subscriber sign-in' : 'Admin sign-in'}</Link>
      </p>
    </section>
  );
}

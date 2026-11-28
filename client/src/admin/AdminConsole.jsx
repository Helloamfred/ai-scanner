import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { Logo } from '../components/ui.jsx';
import { bootDesk } from '../desk/boot.js';
import { useBus, toasts, sync, flush } from '../desk/core/store.js';
import { conn } from '../desk/core/deriv.js';
import { signals } from '../desk/core/engine.js';
import { stopLease } from '../desk/core/lease.js';
import { Btn, Icon } from '../desk/ui/kit.jsx';
import Home from '../desk/screens/Home.jsx';
import Signals from '../desk/screens/Signals.jsx';
import Scanner from '../desk/screens/Scanner.jsx';
import Fast from '../desk/screens/Fast.jsx';
import Review from '../desk/screens/Review.jsx';
import Settings from '../desk/screens/Settings.jsx';
import BusinessStrip from './BusinessStrip.jsx';
import Users from './Users.jsx';
import ReviewsAdmin from './ReviewsAdmin.jsx';
import Integrations from './Integrations.jsx';
import SecurityPanel from '../components/SecurityPanel.jsx';
import '../desk/desk.css';

const VIEWS = {
  home: { title: 'Desk', icon: 'home', group: 'Desk' },
  signals: { title: 'Signals', icon: 'signals', group: 'Desk' },
  scanner: { title: 'Scanner', icon: 'scan', group: 'Desk' },
  fast: { title: 'Fast trader', icon: 'fast', group: 'Desk' },
  review: { title: 'Review', icon: 'review', group: 'Desk' },
  users: { title: 'Subscribers', icon: 'users', group: 'Business' },
  reviews: { title: 'Reviews', icon: 'star', group: 'Business' },
  markets: { title: 'Markets & news', icon: 'chart', group: 'Business' },
  settings: { title: 'Settings', icon: 'settings', group: 'Business' },
  more: { title: 'More', icon: 'more', mobileOnly: true },
};
const TABS = ['home', 'signals', 'scanner', 'users', 'more'];
const MORE = ['fast', 'review', 'reviews', 'markets', 'settings'];
const MORE_TEXT = {
  fast: 'Deriv Even/Odd and Multipliers, paper, demo or real',
  review: 'What wins, what loses, and one-tap fixes',
  reviews: 'Approve subscriber reviews for the website',
  markets: 'TradingView, live rates, NYT and X keys for the dashboard',
  settings: 'Publishing, Deriv, MT5 bridge, Claude AI, 2FA',
};

function MoreMenu({ go, onSignOut }) {
  return (
    <div className="dk-screen">
      <div className="panel adm-menu">
        {MORE.map((v) => (
          <button type="button" key={v} className="adm-mi" onClick={() => go(v)}>
            <span className="adm-mi-ic"><Icon name={VIEWS[v].icon} /></span>
            <span className="dk-grow"><b>{VIEWS[v].title}</b><small>{MORE_TEXT[v]}</small></span>
            <Icon name="chevron" size={18} />
          </button>
        ))}
        <a className="adm-mi" href="/">
          <span className="adm-mi-ic"><Icon name="chart" /></span>
          <span className="dk-grow"><b>Open the website</b><small>Home, markets, track record and reviews</small></span>
          <Icon name="chevron" size={18} />
        </a>
        <button type="button" className="adm-mi" onClick={onSignOut}>
          <span className="adm-mi-ic"><Icon name="logout" /></span>
          <span className="dk-grow"><b>Sign out</b><small>Auto-scan moves to another open admin device</small></span>
        </button>
      </div>
    </div>
  );
}

export default function AdminConsole() {
  const { access, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const view = VIEWS[params.get('v')] ? params.get('v') : 'home';
  const [state, setState] = useState('loading');
  const [error, setError] = useState('');
  useBus('conn', 'toast', 'signals', 'sync', 'lease');

  const start = () => {
    setState('loading');
    bootDesk(access.user).then(() => setState('ready')).catch((e) => { setError(e.message); setState('error'); });
  };
  useEffect(start, []); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (v, filter) => {
    navigate(`/admin?v=${v}${filter ? `&f=${filter}` : ''}`);
    window.scrollTo(0, 0);
  };
  async function signOut() {
    stopLease();
    await flush().catch(() => {});
    await logout();
    navigate('/admin/login', { replace: true });
  }

  const open = signals.filter((s) => s.status !== 'closed').length;
  const t = VIEWS[view];
  let screen;
  if (state === 'error') {
    screen = (
      <div className="dk-screen"><div className="panel dk-card">
        <h2>The desk couldn't start</h2>
        <p className="muted">{error}</p>
        <Btn kind="primary" onClick={start}>Try again</Btn>
      </div></div>
    );
  } else if (state === 'loading') {
    screen = <div className="dk-screen"><p className="muted">Loading your desk…</p></div>;
  } else {
    screen = {
      home: <Home go={go} top={<BusinessStrip go={go} />} />,
      signals: <Signals />,
      scanner: <Scanner />,
      fast: <Fast />,
      review: <Review />,
      users: <Users key={params.get('f') || 'all'} initialFilter={params.get('f') || 'all'} />,
      reviews: <ReviewsAdmin />,
      markets: <Integrations />,
      settings: <><div className="dk-screen adm-sec"><SecurityPanel /></div><Settings /></>,
      more: <MoreMenu go={go} onSignOut={signOut} />,
    }[view];
  }

  const navItem = (v) => (
    <button type="button" key={v} className={`adm-nav-i ${view === v ? 'is-active' : ''}`} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}>
      <Icon name={VIEWS[v].icon} size={19} /><span>{VIEWS[v].title}</span>
      {v === 'signals' && open > 0 && <em className="adm-count">{open}</em>}
    </button>
  );

  return (
    <div className="desk adm">
      <aside className="adm-side" aria-label="Admin">
        <div className="adm-side-logo"><Logo to="/admin" /><span className="adm-badge">Admin</span></div>
        <nav className="adm-nav">
          <p className="adm-nav-h">Desk</p>
          {Object.keys(VIEWS).filter((v) => VIEWS[v].group === 'Desk').map(navItem)}
          <p className="adm-nav-h">Business</p>
          {Object.keys(VIEWS).filter((v) => VIEWS[v].group === 'Business').map(navItem)}
        </nav>
        <div className="adm-side-foot">
          <span className="adm-me"><span className="avatar avatar-sm">{(access.user.email || '?')[0].toUpperCase()}</span><span className="dk-grow"><b>{access.user.email}</b><small>Admin</small></span></span>
          <button type="button" className="btn btn-ghost btn-sm btn-block" onClick={signOut}><Icon name="logout" size={16} /> Sign out</button>
        </div>
      </aside>

      <div className="adm-main">
        <header className="adm-top">
          <span className="adm-top-logo"><Logo to="/admin" size={26} /></span>
          <h1>{t.title}</h1>
          <span className={`adm-save is-${sync.state}`} title={sync.err || ''}>{sync.state === 'error' ? 'Not saved' : sync.state === 'pending' ? 'Saving…' : ''}</span>
          <span className={`dk-live is-${conn.state}`} title={conn.detail}><i />{conn.text}</span>
        </header>
        <main className="adm-body" id="main">{screen}</main>
      </div>

      <nav className="adm-tabs" aria-label="Admin sections">
        {TABS.map((v) => {
          const on = view === v || (v === 'more' && MORE.includes(view));
          return (
            <button type="button" key={v} className={on ? 'is-active' : ''} aria-current={on ? 'page' : undefined} onClick={() => go(v)}>
              <Icon name={VIEWS[v].icon} size={22} />
              <span>{v === 'users' ? 'Users' : v === 'home' ? 'Home' : VIEWS[v].title}</span>
              {v === 'signals' && open > 0 && <em className="adm-count">{open}</em>}
            </button>
          );
        })}
      </nav>

      <div className="dk-toasts" aria-live="polite">{toasts.map((x) => <div key={x.id} className={`dk-toast ${x.kind ? 'is-' + x.kind : ''}`}>{x.msg}</div>)}</div>
    </div>
  );
}

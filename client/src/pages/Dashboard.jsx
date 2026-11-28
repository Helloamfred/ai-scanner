// Subscriber dashboard: a light, card-based market board. Category tabs across the top (bottom tabs on
// phones), filter chips, one card per signal with Place trade / Skip, and a side rail for broker, sessions
// and channels.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { PLAN_INFO } from '../format.js';
import { DiscordCard, TelegramCard, useDelivery } from '../components/Channels.jsx';
import { AccountTab, ActivityFeed, BillingTab, SignalsTab } from '../components/AccountTabs.jsx';
import { BrokersView, KIND_LABEL, TradesView, useTrading } from '../components/TradingTab.jsx';
import SignalBoard from '../components/SignalBoard.jsx';
import Icon from '../components/Icon.jsx';
import ReviewPanel from '../components/ReviewPanel.jsx';
import SecurityPanel from '../components/SecurityPanel.jsx';
import MarketsHub, { RatesTicker } from '../components/MarketsHub.jsx';
import { Alert, Logo, Spinner } from '../components/ui.jsx';
import { Sessions } from '../desk/screens/Home.jsx';
import { Icon as DeskIcon } from '../desk/ui/kit.jsx';
import '../dashboard.css';

const TABS = [
  { id: 'signals', label: 'Live signals', icon: 'signals' },
  { id: 'markets', label: 'Markets & news', icon: 'chart' },
  { id: 'trades', label: 'My trades', icon: 'bolt' },
  { id: 'brokers', label: 'Brokers', icon: 'coin' },
  { id: 'results', label: 'Results', icon: 'chart' },
  { id: 'channels', label: 'Channels', icon: 'send' },
  { id: 'billing', label: 'Billing', icon: 'list' },
  { id: 'account', label: 'Account', icon: 'user' },
];
const BOTTOM = ['signals', 'markets', 'trades', 'brokers', 'more'];
const ALIASES = { overview: 'signals', trading: 'trades' }; // links in older Telegram/Discord messages

function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('aiscan-theme') || 'light';
    } catch {
      return 'light';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('aiscan-theme', theme);
    } catch {
      /* private mode */
    }
    // Light = GenZ theme (on <html> for the whole app). Dark mode is dashboard-only.
    document.documentElement.classList.toggle('gz', theme === 'light');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f5f1ff' : '#0b1424');
    return () => {
      document.documentElement.classList.add('gz');
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#f5f1ff');
    };
  }, [theme]);
  return [theme, () => setTheme((x) => (x === 'light' ? 'dark' : 'light'))];
}

function LiveSessions() {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);
  return <Sessions />;
}

function AccountMenu({ email, onSignOut, onBilling, onRenew, theme, toggleTheme }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (e.type === 'keydown' && e.key !== 'Escape') return;
      if (e.type === 'mousedown' && ref.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div className="account" ref={ref}>
      <button type="button" className="account-btn" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        <span className="avatar" aria-hidden="true">{email[0].toUpperCase()}</span>
        <Icon name="chevronDown" size={16} />
        <span className="sr-only">Account menu</span>
      </button>
      {open && (
        <div className="account-menu" role="menu">
          <p>Signed in as {email}</p>
          <div className="menu-links">
            <Link to="/track-record" role="menuitem">Track record</Link>
            <Link to="/markets" role="menuitem">Markets</Link>
            <Link to="/reviews" role="menuitem">Reviews</Link>
          </div>
          <button type="button" role="menuitem" onClick={toggleTheme}>
            <Icon name={theme === 'light' ? 'eye' : 'eyeOff'} size={18} /> {theme === 'light' ? 'Dark mode' : 'Light mode'}
          </button>
          {onBilling && (
            <button type="button" role="menuitem" onClick={onBilling}>
              <Icon name="card" size={18} /> Manage billing
            </button>
          )}
          {onRenew && (
            <button type="button" role="menuitem" onClick={onRenew}>
              <Icon name="plus" size={18} /> Add more time
            </button>
          )}
          <button type="button" role="menuitem" onClick={onSignOut}>
            <Icon name="logout" size={18} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/* Side rail: your broker, channels and sessions at a glance */
function BrokerBox({ t, go }) {
  return (
    <section className="kx-box" aria-labelledby="rail-broker">
      <div className="kx-box-head"><h2 id="rail-broker">Your broker</h2><button type="button" className="kx-link" onClick={() => go('brokers')}>{t.accounts.length ? 'Manage' : 'Connect'}</button></div>
      {!t.loaded ? <Spinner /> : !t.accounts.length ? (
        <div className="kx-box-cta">
          <p>Add your Deriv or MT4/MT5 account ID, then press <b>Place trade</b> on any signal.</p>
          <button type="button" className="btn btn-primary btn-sm btn-block" onClick={() => go('brokers')}>Connect a broker</button>
        </div>
      ) : (
        <ul className="kx-acc-list">
          {t.accounts.map((a) => (
            <li key={a.id}>
              <span className={`kx-acc-dot ${a.status === 'connected' && a.enabled ? 'is-on' : a.status === 'connected' ? '' : 'is-warn'}`} aria-hidden="true" />
              <span className="kx-acc-name"><b>{a.label}</b><small>{KIND_LABEL(a)} · {a.status !== 'connected' ? 'finish connecting' : a.enabled ? (a.mode === 'auto' ? 'places automatically' : 'asks before each trade') : 'off'}</small></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ChannelsBox({ status, go }) {
  if (!status) return null;
  const rows = [['Telegram', status.telegram], ['Discord', status.discord]];
  return (
    <section className="kx-box" aria-labelledby="rail-ch">
      <div className="kx-box-head"><h2 id="rail-ch">Signal channels</h2><button type="button" className="kx-link" onClick={() => go('channels')}>Manage</button></div>
      <ul className="kx-acc-list">
        {rows.map(([name, c]) => (
          <li key={name}>
            <span className={`kx-acc-dot ${c.joined ? 'is-on' : c.linked ? 'is-warn' : ''}`} aria-hidden="true" />
            <span className="kx-acc-name"><b>{name}</b><small>{c.joined ? `Joined${c.username ? ` as ${c.username}` : ''}` : c.linked ? 'Linked, join the channel' : 'Not connected'}</small></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Dashboard() {
  const { access, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const { status, setStatus, error: deliveryError, watch, watching } = useDelivery();
  const [error, setError] = useState('');
  const [params] = useSearchParams();
  const raw = ALIASES[params.get('tab')] || params.get('tab');
  const tab = TABS.some((x) => x.id === raw) || raw === 'more' ? raw : 'signals';
  const [overview, setOverview] = useState(null);
  const [query, setQuery] = useState('');
  const [theme, toggleTheme] = useTheme();
  const t = useTrading();

  useEffect(() => {
    api('/me/overview').then(setOverview).catch(() => setOverview(null));
  }, [status]);

  useEffect(() => {
    if (!deliveryError) return;
    if (['DEVICE_LIMIT', 'DEVICE_NOT_ACTIVATED', 'SUBSCRIPTION_REQUIRED', 'NOT_AUTHENTICATED'].includes(deliveryError.code)) {
      refresh().then((next) => navigate(next.user ? `/${next.next}` : '/login', { replace: true }));
    } else {
      setError(deliveryError.message);
    }
  }, [deliveryError, refresh, navigate]);

  async function manageBilling() {
    try {
      const { url } = await api('/billing/portal', { method: 'POST' });
      window.location.assign(url);
    } catch (err) {
      setError(err.message);
    }
  }
  const go = (id) => {
    navigate(id === 'signals' ? '/dashboard' : `/dashboard?tab=${id}`, { replace: true });
    window.scrollTo(0, 0);
  };

  const sub = access.subscription;
  const plan = PLAN_INFO[sub.plan];
  const until = sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  const daysLeft = sub.currentPeriodEnd ? Math.ceil((new Date(sub.currentPeriodEnd).getTime() - Date.now()) / 86400000) : null;
  const endingSoon = sub.canExtend && daysLeft !== null && daysLeft <= 7;
  const nothingLinked = status && !status.telegram.linked && !status.discord.linked;
  const waiting = t.pending.length;
  const title = { signals: 'Live signals', markets: 'Markets & news', trades: 'My trades', brokers: 'Brokers', results: 'Results', channels: 'Signal channels', billing: 'Billing', account: 'Account', more: 'More' }[tab];

  // The one banner that matters most right now, in the spot a promo would sit.
  let banner = null;
  if (waiting && ['signals', 'brokers'].includes(tab)) {
    banner = { tone: 'go', title: `${waiting} trade${waiting > 1 ? 's are' : ' is'} waiting for you`, text: 'Press Place trade to send it to your broker with the stop and target set, or Skip it.', cta: ['Review trades', () => go('trades')] };
  } else if (t.loaded && !t.accounts.length && tab === 'signals') {
    banner = { tone: 'brand', title: 'Trade these signals on your own broker', text: 'Add your Deriv or MT4/MT5 account ID. When a signal comes in, press Place trade and the order is placed for you.', cta: ['Connect a broker', () => go('brokers')], cta2: ['How it works', () => go('brokers')] };
  } else if (nothingLinked && tab === 'signals') {
    banner = { tone: 'brand', title: "You're not getting signal alerts yet", text: 'Connect Telegram or Discord so each signal reaches your phone the moment it goes out.', cta: ['Connect a channel', () => go('channels')] };
  } else if (endingSoon) {
    banner = { tone: 'warn', title: `Your plan ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`, text: `Add time now and it starts after ${until}. When a plan ends you're removed from the channels.`, cta: ['Add more time', () => navigate('/plans?renew=1')] };
  }

  return (
    <div className={`kx ${theme === 'light' ? 'gz' : ''}`} data-theme={theme}>
      <header className="kx-top">
        <div className="kx-top-row">
          <Logo to="/dashboard" />
          <label className="kx-search">
            <Icon name="search" size={18} />
            <input type="search" placeholder="Search markets" value={query} onChange={(e) => { setQuery(e.target.value); if (tab !== 'signals') go('signals'); }} aria-label="Search signals by market" />
          </label>
          <nav className="kx-top-links" aria-label="Website">
            <Link to="/track-record">Track record</Link>
            <Link to="/markets">Markets</Link>
          </nav>
          <div className="kx-top-right">
            {daysLeft !== null && (
              <button type="button" className={`kx-plan ${endingSoon ? 'is-warn' : ''}`} onClick={() => go('billing')}>
                <span className="kx-plan-dot" aria-hidden="true" />{Math.max(daysLeft, 0)} days left
              </button>
            )}
            {sub.canExtend && <button type="button" className="btn btn-primary btn-sm kx-add" onClick={() => navigate('/plans?renew=1')}>Add time</button>}
            <AccountMenu
              email={access.user.email}
              onSignOut={logout}
              onBilling={sub.canManage ? manageBilling : null}
              onRenew={sub.canExtend ? () => navigate('/plans?renew=1') : null}
              theme={theme}
              toggleTheme={toggleTheme}
            />
          </div>
        </div>
        <nav className="kx-cats" aria-label="Sections">
          {TABS.map((x) => (
            <button key={x.id} type="button" className={tab === x.id ? 'is-active' : ''} aria-current={tab === x.id ? 'page' : undefined} onClick={() => go(x.id)}>
              {x.label}
              {x.id === 'trades' && waiting > 0 && <span className="kx-count">{waiting}</span>}
              {x.id === 'channels' && nothingLinked && <span className="kx-dot" aria-label="needs attention" />}
            </button>
          ))}
        </nav>
        <RatesTicker />
      </header>

      <main className="kx-main">
        <div className="kx-title-row">
          <h1>{title}</h1>
          {tab === 'signals' && <span className="kx-live"><i aria-hidden="true" />Live</span>}
          {tab === 'signals' && overview && (
            <span className="kx-summary">
              {overview.last30.winRate != null ? `${overview.last30.winRate}% won in the last 30 days` : 'No closed signals in the last 30 days'}
              {plan ? ` · ${plan.name} plan${until ? `, ${sub.provider === 'stripe' ? 'renews' : 'until'} ${until}` : ''}` : ''}
            </span>
          )}
        </div>

        {banner && (
          <section className={`kx-banner is-${banner.tone}`}>
            <div>
              <h2>{banner.title}</h2>
              <p>{banner.text}</p>
            </div>
            <div className="kx-banner-ctas">
              <button type="button" className="btn btn-primary" onClick={banner.cta[1]}>{banner.cta[0]}</button>
              {banner.cta2 && <button type="button" className="btn btn-secondary" onClick={banner.cta2[1]}>{banner.cta2[0]}</button>}
            </div>
          </section>
        )}
        <Alert>{error}</Alert>

        {tab === 'signals' && (
          <div className="kx-layout">
            <div className="kx-col-main"><SignalBoard t={t} query={query} goBrokers={() => go('brokers')} /></div>
            <aside className="kx-rail">
              <BrokerBox t={t} go={go} />
              <ChannelsBox status={status} go={go} />
              <LiveSessions />
              <ActivityFeed limit={5} />
              <ReviewPanel defaultName={access.user.email.split('@')[0]} />
            </aside>
          </div>
        )}
        {tab === 'trades' && <TradesView t={t} goBrokers={() => go('brokers')} />}
        {tab === 'brokers' && <BrokersView t={t} />}
        {tab === 'results' && <SignalsTab closedOnly />}
        {tab === 'channels' && (
          !status ? <div className="panel empty"><Spinner label="Loading your channels" /></div> : (
            <div className="channels">
              <TelegramCard s={status.telegram} onChange={setStatus} watch={watch} watching={watching} />
              <DiscordCard s={status.discord} onChange={setStatus} />
            </div>
          )
        )}
        {tab === 'billing' && <BillingTab sub={sub} onManage={manageBilling} />}
        {tab === 'account' && (
          <div className="kx-stack">
            <SecurityPanel />
            <AccountTab user={access.user} device={access.device} />
          </div>
        )}
        {tab === 'markets' && <MarketsHub theme={theme} />}
        {tab === 'more' && (
          <div className="kx-more">
            {['results', 'channels', 'billing', 'account'].map((id) => {
              const x = TABS.find((y) => y.id === id);
              return (
                <button key={id} type="button" className="kx-more-i" onClick={() => go(id)}>
                  <span className="kx-more-ic"><DeskIcon name={x.icon} /></span><b>{x.label}</b><Icon name="chevronRight" size={18} />
                </button>
              );
            })}
            <Link className="kx-more-i" to="/track-record"><span className="kx-more-ic"><DeskIcon name="chart" /></span><b>Track record</b><Icon name="chevronRight" size={18} /></Link>
            <button type="button" className="kx-more-i" onClick={toggleTheme}><span className="kx-more-ic"><DeskIcon name="settings" /></span><b>{theme === 'light' ? 'Dark mode' : 'Light mode'}</b></button>
            <button type="button" className="kx-more-i" onClick={logout}><span className="kx-more-ic"><DeskIcon name="logout" /></span><b>Sign out</b></button>
            <ActivityFeed limit={6} />
            <LiveSessions />
          </div>
        )}
        <p className="kx-fine">Signals are analysis, not financial advice. Trading involves risk of loss; only trade what you can afford to lose.</p>
      </main>

      <nav className="kx-bottom" aria-label="Sections">
        {BOTTOM.map((id) => {
          const x = TABS.find((y) => y.id === id) || { id: 'more', label: 'More', icon: 'more' };
          const on = tab === id || (id === 'more' && ['results', 'channels', 'billing', 'account', 'more'].includes(tab));
          return (
            <button key={id} type="button" className={on ? 'is-active' : ''} aria-current={on ? 'page' : undefined} onClick={() => go(id)}>
              <DeskIcon name={x.icon} size={22} />
              <span>{id === 'signals' ? 'Signals' : id === 'trades' ? 'Trades' : id === 'markets' ? 'Markets' : x.label}</span>
              {id === 'trades' && waiting > 0 && <em className="kx-bottom-n">{waiting}</em>}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

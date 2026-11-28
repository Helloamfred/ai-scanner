import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { ALL_PAIRS, BRAND } from '../content.js';
import Icon from './Icon.jsx';
import TradingViewWidget, { TV_THEME } from './TradingView.jsx';
import { Logo } from './ui.jsx';

const NAV = [
  { to: '/markets', label: 'Markets' },
  { to: '/track-record', label: 'Track record' },
  { to: '/reviews', label: 'Reviews' },
  { to: '/#pricing', label: 'Pricing' },
];

function useScrolled() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return scrolled;
}

export function TickerTape() {
  return (
    <div className="ticker">
      <TradingViewWidget
        widget="ticker-tape"
        title="Live prices"
        config={{
          ...TV_THEME,
          symbols: ALL_PAIRS.slice(0, 10).map((p) => ({ proName: p.tv, title: p.pair })),
          showSymbolLogo: false,
          displayMode: 'compact',
        }}
      />
    </div>
  );
}

/** Header, live ticker and footer shared by the four public pages. */
export default function SiteLayout({ children, ticker = true }) {
  const scrolled = useScrolled();
  const { access } = useAuth();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const signedIn = Boolean(access?.user);
  const appPath = signedIn ? `/${access.next === 'login' ? 'dashboard' : access.next}` : '/signup';

  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    <>
      <header className={`site-header ${scrolled ? 'is-scrolled' : ''}`}>
        <div className="site-header-inner">
          <Logo />
          <nav className="site-nav" aria-label="Main">
            {NAV.map((n) =>
              n.to.startsWith('/#') ? (
                <a key={n.to} className="nav-link" href={n.to}>{n.label}</a>
              ) : (
                <Link key={n.to} className="nav-link" to={n.to} aria-current={pathname === n.to ? 'page' : undefined}>
                  {n.label}
                </Link>
              ),
            )}
          </nav>
          <div className="site-actions">
            {signedIn ? (
              <Link className="btn btn-primary btn-sm" to={appPath}>Open dashboard</Link>
            ) : (
              <>
                <Link className="btn btn-ghost btn-sm hide-xs" to="/login">Sign in</Link>
                <Link className="btn btn-primary btn-sm" to="/signup">Get started</Link>
              </>
            )}
            <button
              type="button"
              className="menu-btn"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Icon name={menuOpen ? 'close' : 'menu'} size={22} />
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav id="mobile-menu" className="mobile-menu" aria-label="Main">
            {NAV.map((n) =>
              n.to.startsWith('/#') ? (
                <a key={n.to} href={n.to} onClick={() => setMenuOpen(false)}>{n.label}</a>
              ) : (
                <Link key={n.to} to={n.to} aria-current={pathname === n.to ? 'page' : undefined}>{n.label}</Link>
              ),
            )}
            {!signedIn && <Link to="/login">Sign in</Link>}
          </nav>
        )}
      </header>
      {ticker && <TickerTape />}

      <main>{children}</main>

      <footer className="site-footer">
        <div className="container">
          <span>© {new Date().getFullYear()} {BRAND.name}</span>
          <nav aria-label="Footer">
            <Link to="/markets">Markets</Link>
            <Link to="/track-record">Track record</Link>
            <Link to="/reviews">Reviews</Link>
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
            <a href={`mailto:${BRAND.supportEmail}`}>Contact support</a>
          </nav>
          <p className="risk-note">
            Trading currencies, gold and crypto carries a high risk of loss and isn't suitable for everyone. Scan results and the track record
            are information for your own analysis, not financial advice, and past results don't guarantee future ones.
          </p>
        </div>
      </footer>
    </>
  );
}

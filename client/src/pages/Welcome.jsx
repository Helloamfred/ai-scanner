// Three-page intro shown before sign-in (first visit to /login or /signup, or "How it works").
// Swipe, use the arrow keys, or press Next. Skip goes straight to where the visitor was heading.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon.jsx';
import { Logo } from '../components/ui.jsx';

export const INTRO_KEY = 'aiscan-intro-seen';
export function introSeen() {
  try {
    return localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return true;
  }
}
function markSeen() {
  try {
    localStorage.setItem(INTRO_KEY, '1');
  } catch {
    /* private mode */
  }
}

function ArtSignals() {
  return (
    <div className="wl-art wl-art-1" aria-hidden="true">
      <div className="wl-phone">
        <div className="wl-note is-a"><b>🟢 BUY EUR/USD · 1H</b><small>AI Scanner · just now</small></div>
        <div className="wl-note is-b"><b>🔒 Premium · XAU/USD · 3.1R</b><small>Telegram · 2 min ago</small></div>
        <div className="wl-note is-c"><b>TP1 hit ✅ GBP/JPY</b><small>Discord · 6 min ago</small></div>
      </div>
      <span className="wl-sticker is-lime">24/7 scan</span>
      <span className="wl-sticker is-pink">Forex · Gold · Crypto</span>
    </div>
  );
}
function ArtFree() {
  return (
    <div className="wl-art wl-art-2" aria-hidden="true">
      <div className="wl-card">
        <div className="wl-card-h"><b>EUR/USD</b><span className="wl-tag is-buy">Buy</span><span className="wl-tag">Free</span></div>
        <div className="wl-rows">
          <span>Entry <b>1.08000</b></span><span>Stop <b>1.07700</b></span><span>TP1 <b>1.08510</b> · 1.7R</span><span>TP2 <b>1.09080</b></span>
        </div>
        <span className="wl-btn">Place trade</span>
      </div>
      <span className="wl-sticker is-cyan">Every level shown</span>
    </div>
  );
}
function ArtCode() {
  return (
    <div className="wl-art wl-art-3" aria-hidden="true">
      <div className="wl-card is-locked">
        <div className="wl-card-h"><b>XAU/USD</b><span className="wl-tag is-lock">🔒 Code-locked</span><span className="wl-rr">3.1R</span></div>
        <div className="wl-rows is-redacted"><span /><span /><span /></div>
        <div className="wl-code"><span className="mono">AIS-7KQ3-9XPM-T4WD</span><span className="wl-btn">Place trade</span></div>
      </div>
      <span className="wl-sticker is-yellow">Placed on your broker ✓</span>
      <span className="wl-sticker is-pink is-2">Only works for you</span>
    </div>
  );
}

const SLIDES = [
  {
    art: ArtSignals,
    title: 'Setups find you',
    text: 'The scanner watches forex, gold and crypto around the clock. Every signal lands on your dashboard and in your Telegram or Discord the moment it goes out.',
  },
  {
    art: ArtFree,
    title: 'Everyday trades come in full',
    text: 'Signals under 2R come with every level: direction, entry, stop and targets. Press Place trade and the order goes to your own broker.',
  },
  {
    art: ArtCode,
    title: 'Big trades come with your code',
    text: "Signals at 2R and up stay private. You get a personal trade code: paste it in your dashboard and the trade is placed for you. It only works on your account, so a shared code does nothing.",
  },
];

export default function Welcome() {
  const [params] = useSearchParams();
  const next = ['/login', '/signup'].includes(params.get('next')) ? params.get('next') : '/signup';
  const navigate = useNavigate();
  const [i, setI] = useState(0);
  const [drag, setDrag] = useState(0);
  const start = useRef(null);
  const last = i === SLIDES.length - 1;

  const go = (to) => setI(Math.max(0, Math.min(SLIDES.length - 1, to)));
  const finish = (to = next) => {
    markSeen();
    navigate(to, { replace: true });
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') go(i + 1);
      if (e.key === 'ArrowLeft') go(i - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [i]);

  const onDown = (e) => {
    start.current = { x: e.clientX, y: e.clientY };
  };
  const onMove = (e) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    if (Math.abs(dx) > Math.abs(e.clientY - start.current.y)) setDrag(dx);
  };
  const onUp = () => {
    if (Math.abs(drag) > 60) go(i + (drag < 0 ? 1 : -1));
    start.current = null;
    setDrag(0);
  };

  return (
    <div className="wl gz">
      <header className="wl-top">
        <Logo />
        <button type="button" className="wl-skip" onClick={() => finish()}>Skip</button>
      </header>

      <main className="wl-main">
        <section className="wl-carousel" aria-roledescription="carousel" aria-label="How AI Scanner works">
          <div
            className="wl-track"
            style={{ transform: `translateX(calc(${-i * 100}% + ${drag}px))`, transition: start.current ? 'none' : undefined }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerLeave={() => start.current && onUp()}
          >
            {SLIDES.map((s, k) => {
              const Art = s.art;
              return (
                <div key={s.title} className="wl-slide" role="group" aria-roledescription="slide" aria-label={`${k + 1} of ${SLIDES.length}`} aria-hidden={k !== i} inert={k !== i ? '' : undefined}>
                  <Art />
                  <div className="wl-copy">
                    <h1>{s.title}</h1>
                    <p>{s.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <nav className="wl-controls" aria-label="Intro pages">
          <div className="wl-dots">
            {SLIDES.map((s, k) => (
              <button key={s.title} type="button" className={k === i ? 'is-on' : ''} aria-label={`Page ${k + 1}: ${s.title}`} aria-current={k === i ? 'step' : undefined} onClick={() => go(k)} />
            ))}
          </div>
          {last ? (
            <div className="wl-ctas">
              <button type="button" className="btn btn-primary btn-lg" onClick={() => finish('/signup')}>Create account</button>
              <button type="button" className="btn btn-secondary btn-lg" onClick={() => finish('/login')}>I have an account</button>
            </div>
          ) : (
            <div className="wl-ctas">
              {i > 0 && <button type="button" className="btn btn-secondary btn-lg" onClick={() => go(i - 1)}><Icon name="arrowLeft" size={18} /> Back</button>}
              <button type="button" className="btn btn-primary btn-lg" onClick={() => go(i + 1)}>Next</button>
            </div>
          )}
        </nav>
        <p className="wl-fine">
          Signals are analysis, not financial advice. <Link to="/track-record" onClick={markSeen}>See every past result</Link>
        </p>
      </main>
    </div>
  );
}

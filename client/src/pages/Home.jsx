import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { ALL_PAIRS, BRAND, FAQ, FEATURES, STEPS } from '../content.js';
import { PLAN_INFO, planPrice, yearlySavings } from '../format.js';
import Icon from '../components/Icon.jsx';
import ScanVisual from '../components/ScanVisual.jsx';
import SiteLayout from '../components/SiteLayout.jsx';
import PairCard from '../components/PairCard.jsx';
import { ReviewCard } from './Reviews.jsx';

// Shown inside the hero illustration only (clearly captioned as example data).
const EXAMPLE_ROWS = [
  { pair: 'EUR/USD', signal: 'Buy', up: true, c: 82 },
  { pair: 'XAU/USD', signal: 'Buy', up: true, c: 74 },
  { pair: 'GBP/JPY', signal: 'Sell', up: false, c: 67 },
];

const PAY_METHODS = [
  { icon: 'phone', label: 'M-Pesa' },
  { icon: 'coin', label: 'Crypto' },
  { icon: 'card', label: 'Card' },
];

export default function Home() {
  const [billing, setBilling] = useState(null);
  const [record, setRecord] = useState(null);
  const [reviews, setReviews] = useState(null);

  useEffect(() => {
    api('/billing/config').then(setBilling).catch(() => setBilling({ plans: {} }));
    api('/public/track-record').then(setRecord).catch(() => setRecord(null));
    api('/public/reviews?limit=2').then(setReviews).catch(() => setReviews(null));
  }, []);

  const decided = record ? record.summary.wins + record.summary.losses : 0;

  const savings = yearlySavings(billing?.plans);

  return (
    <SiteLayout>
        <section className="hero">
          <div className="container hero-grid">
            <div>
              <h1>{BRAND.tagline}</h1>
              <p className="hero-intro">{BRAND.intro}</p>
              <div className="hero-ctas">
                <Link to="/signup" className="btn btn-primary btn-lg">Create your account</Link>
                <a href="#pricing" className="btn btn-secondary btn-lg">See pricing</a>
              </div>
              <div className="hero-pay" aria-label="Payment methods">
                Pay with
                {PAY_METHODS.map((m) => (
                  <span key={m.label}>
                    <Icon name={m.icon} size={18} /> {m.label}
                  </span>
                ))}
              </div>
            </div>

            <figure className="scanner-window" style={{ margin: 0 }}>
              <div className="scanner-window-bar">
                <span className="sw-dots" aria-hidden="true"><i /><i /><i /></span>
                <span className="live">
                  <span className="dot" aria-hidden="true" /> Scanning {ALL_PAIRS.length} pairs
                </span>
                <span className="sw-name">{BRAND.name}</span>
              </div>
              <div className="sw-chart">
                <ScanVisual />
              </div>
              <ul className="sw-results" aria-hidden="true">
                {EXAMPLE_ROWS.map((r) => (
                  <li key={r.pair}>
                    <span className="sw-pair">{r.pair}</span>
                    <span className={`signal ${r.up ? 'is-up' : 'is-down'}`}>{r.signal}</span>
                    <span className="conf">
                      <span className="conf-bar"><i style={{ width: `${r.c}%` }} /></span>
                      {r.c}%
                    </span>
                  </li>
                ))}
              </ul>
              <figcaption className="scanner-caption">Illustration with example data, not live signals.</figcaption>
            </figure>
          </div>
        </section>

        <section className="section" id="how-it-works" aria-labelledby="how-title">
          <div className="container">
            <div className="section-head">
              <h2 id="how-title">From sign-up to your first scan in three steps</h2>
            </div>
            <ol className="steps">
              {STEPS.map((s, i) => (
                <li key={s.title}>
                  <span className="step-num" aria-hidden="true">{i + 1}</span>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="section section-alt" aria-labelledby="features-title">
          <div className="container">
            <div className="section-head">
              <h2 id="features-title">Less chart-flipping, more deciding</h2>
              <p>Everything in your dashboard is built around one question: which pairs deserve your attention right now?</p>
            </div>
            <div className="features">
              {FEATURES.map((f) => (
                <div className="feature" key={f.title}>
                  <span className="feature-icon">
                    <Icon name={f.icon} size={24} />
                  </span>
                  <div>
                    <h3>{f.title}</h3>
                    <p>{f.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="proof-title">
          <div className="container">
            <div className="section-head">
              <h2 id="proof-title">Proof, not promises</h2>
              <p>Our accuracy is calculated live from every closed signal, and our reviews come only from paying subscribers.</p>
            </div>
            <div className="proof-grid">
              <div className="panel proof-stat">
                {decided > 0 ? (
                  <>
                    <span className="stat-label">Win rate, all time</span>
                    <span className="stat-value">{record.summary.winRate}%</span>
                    <span className="muted">{record.summary.wins} wins and {record.summary.losses} losses across every closed signal</span>
                  </>
                ) : (
                  <>
                    <span className="stat-label">Track record</span>
                    <span className="proof-empty">Public from the first signal</span>
                    <span className="muted">Every win and every loss is counted as signals close. Nothing is edited or removed.</span>
                  </>
                )}
                <Link to="/track-record" className="btn btn-secondary">See the full track record</Link>
              </div>
              <div className="proof-reviews">
                {reviews?.reviews?.length ? (
                  <>
                    {reviews.reviews.map((r) => (
                      <ReviewCard key={r.id} r={r} />
                    ))}
                    <Link to="/reviews" className="small">Read all {reviews.summary.count} reviews</Link>
                  </>
                ) : (
                  <div className="panel proof-stat">
                    <span className="stat-label">Reviews</span>
                    <span className="proof-empty">Only from verified subscribers</span>
                    <span className="muted">We don't buy reviews or hide fair criticism. Subscribers can share theirs from the dashboard.</span>
                    <Link to="/reviews" className="btn btn-secondary">Go to reviews</Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        <section className="section section-alt" aria-labelledby="pairs-title">
          <div className="container">
            <div className="section-head">
              <h2 id="pairs-title">The pairs it scans</h2>
              <p>Major currency pairs, popular crosses, gold and the two biggest crypto pairs.</p>
            </div>
            <div className="pair-grid">
              {ALL_PAIRS.filter((p) => ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'BTC/USDT', 'ETH/USDT'].includes(p.pair)).map((p) => (
                <PairCard key={p.pair} pair={p} stats={record?.byPair?.find((b) => b.pair === p.pair)} />
              ))}
            </div>
            <Link to="/markets" className="btn btn-secondary" style={{ marginTop: 28 }}>See all {ALL_PAIRS.length} pairs with live charts</Link>
          </div>
        </section>

        <section className="section" id="pricing" aria-labelledby="pricing-title">
          <div className="container">
            <div className="section-head">
              <h2 id="pricing-title">Simple plans, paid your way</h2>
              <p>Both plans include the full scanner. Pick how long you want access.</p>
            </div>
            <div className="pricing-grid">
              {['quarterly', 'yearly'].map((id) => {
                const info = PLAN_INFO[id];
                const price = planPrice(billing?.plans?.[id]);
                const featured = id === 'yearly';
                return (
                  <article key={id} className={`panel price-card ${featured ? 'is-featured' : ''}`}>
                    {featured && savings && <span className="pill pill-amber price-ribbon">Save {savings} a year</span>}
                    <h3>{info.name}</h3>
                    <div className="price-tag">
                      {price ? (
                        <>
                          <span className="price-main">{price.main}</span>
                          <span className="price-per">{info.per}</span>
                        </>
                      ) : (
                        <span className="price-per">{billing ? 'Price shown at checkout' : 'Loading price…'}</span>
                      )}
                    </div>
                    {price?.alt && <p className="price-alt">or {price.alt}</p>}
                    <ul className="price-list">
                      <li><Icon name="check" size={18} strokeWidth={2.2} /> {info.length} of full access</li>
                      <li><Icon name="check" size={18} strokeWidth={2.2} /> Private Telegram channel and Discord server</li>
                      <li><Icon name="check" size={18} strokeWidth={2.2} /> Entry, target and stop on every signal</li>
                      <li><Icon name="check" size={18} strokeWidth={2.2} /> Optional one-tap execution on MT4, MT5 or OANDA</li>
                      <li><Icon name="check" size={18} strokeWidth={2.2} /> Public track record of every result</li>
                    </ul>
                    <Link to="/signup" className={`btn btn-block ${featured ? 'btn-primary' : 'btn-secondary'}`}>
                      Choose {info.name.toLowerCase()}
                    </Link>
                  </article>
                );
              })}
            </div>
            <div className="pay-methods">
              <span><Icon name="phone" /> M-Pesa prompt on your phone</span>
              <span><Icon name="coin" /> USDT, BTC or ETH deposit</span>
              <span><Icon name="card" /> Visa, Mastercard and more</span>
            </div>
          </div>
        </section>

        <section className="section section-alt" aria-labelledby="device-title">
          <div className="container device-explainer">
            <div className="section-head">
              <h2 id="device-title">Your plan, your channel, no sharing</h2>
              <p>
                Channel access is tied to your own Telegram or Discord account, and your subscription is locked to one device. Forwarded invite links
                don't work for anyone else, and access ends automatically when your plan does.
              </p>
            </div>
            <div className="panel device-diagram" aria-hidden="true">
              <div className="device-node is-on">
                <span className="node-icon"><Icon name="device" size={34} /></span>
                Your device
              </div>
              <span className="device-link" />
              <div className="device-node">
                <span className="node-icon"><Icon name="user" size={34} /></span>
                Your account
              </div>
              <span className="device-link" />
              <div className="device-node is-off">
                <span className="node-icon"><Icon name="lock" size={34} /></span>
                Any other device
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="faq" aria-labelledby="faq-title">
          <div className="container">
            <div className="section-head">
              <h2 id="faq-title">Questions, answered</h2>
            </div>
            <div className="faq">
              {FAQ.map((f) => (
                <details key={f.q}>
                  <summary>
                    {f.q}
                    <Icon name="chevronDown" />
                  </summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="cta-band">
          <div className="container">
            <div className="cta-inner">
            <h2>Ready for your first scan?</h2>
            <div className="row">
              <Link to="/signup" className="btn btn-primary btn-lg">Create your account</Link>
              <Link to="/login" className="btn btn-ghost btn-lg">Sign in</Link>
            </div>
            </div>
          </div>
        </section>
    </SiteLayout>
  );
}

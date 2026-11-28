import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import SiteLayout from '../components/SiteLayout.jsx';
import { Stars } from '../components/Stars.jsx';
import { Spinner } from '../components/ui.jsx';

const PAGE = 12;

export function ReviewCard({ r }) {
  return (
    <article className="panel review">
      <div className="review-head">
        <Stars value={r.rating} />
        <span className="muted tiny">{new Date(r.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
      </div>
      <h3>{r.title}</h3>
      <p className="review-body">{r.body}</p>
      <div className="review-foot">
        <span className="avatar avatar-sm" aria-hidden="true">{r.displayName[0].toUpperCase()}</span>
        <span>
          <span className="strong small">{r.displayName}</span>
          {r.country && <span className="muted small">, {r.country}</span>}
        </span>
        <span className="verified"><Icon name="checkCircle" size={15} /> Verified subscriber</span>
      </div>
    </article>
  );
}

export default function Reviews() {
  const { access } = useAuth();
  const [data, setData] = useState(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/public/reviews?limit=${PAGE}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, []);

  async function loadMore() {
    setMore(true);
    try {
      const next = await api(`/public/reviews?limit=${PAGE}&offset=${data.reviews.length}`);
      setData((d) => ({ ...d, reviews: [...d.reviews, ...next.reviews] }));
    } finally {
      setMore(false);
    }
  }

  const s = data?.summary;
  const subscribed = access?.user && access.subscription?.active;

  return (
    <SiteLayout>
      <section className="page-hero">
        <div className="container">
          <h1>Reviews</h1>
          <p className="page-intro">
            Only paying subscribers can leave a review, and every one is marked as verified. We don't pay for reviews or remove fair criticism.
          </p>
        </div>
      </section>

      <section className="section section-tight">
        <div className="container">
          {error && <p className="muted">{error}</p>}
          {!data && !error && <Spinner label="Loading reviews" />}

          {data && s.count === 0 && (
            <div className="panel empty-state">
              <h2>No reviews yet</h2>
              <p className="muted">Reviews show up here once subscribers start sharing their experience. Every one comes from someone who has paid.</p>
              {subscribed ? (
                <Link to="/dashboard" className="btn btn-primary">Write the first review</Link>
              ) : (
                <Link to="/signup" className="btn btn-secondary">Create an account</Link>
              )}
            </div>
          )}

          {data && s.count > 0 && (
            <div className="reviews-layout">
              <aside className="panel review-summary" aria-label="Rating summary">
                <div className="review-score">
                  <span className="stat-value">{s.average.toFixed(1)}</span>
                  <div>
                    <Stars value={s.average} size={20} />
                    <span className="muted small">{s.count} verified review{s.count === 1 ? '' : 's'}</span>
                  </div>
                </div>
                <ul className="dist">
                  {[5, 4, 3, 2, 1].map((n) => {
                    const c = s.distribution[n] || 0;
                    const pct = s.count ? Math.round((c / s.count) * 100) : 0;
                    return (
                      <li key={n} aria-label={`${n} stars: ${c} review${c === 1 ? '' : 's'}`}>
                        <span className="small">{n}</span>
                        <Icon name="star" size={14} />
                        <span className="dist-track" aria-hidden="true"><span className="dist-fill" style={{ width: `${pct}%` }} /></span>
                        <span className="muted tiny dist-count">{c}</span>
                      </li>
                    );
                  })}
                </ul>
                {subscribed ? (
                  <Link to="/dashboard" className="btn btn-secondary btn-block">Write a review</Link>
                ) : (
                  <p className="muted tiny">Subscribers can write a review from their dashboard.</p>
                )}
              </aside>

              <div className="review-list">
                {data.reviews.map((r) => (
                  <ReviewCard key={r.id} r={r} />
                ))}
                {data.reviews.length < s.count && (
                  <button type="button" className="btn btn-secondary" onClick={loadMore} disabled={more}>
                    {more ? 'Loading…' : 'Show more reviews'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </SiteLayout>
  );
}

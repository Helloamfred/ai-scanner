import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Alert, Field } from './ui.jsx';
import { StarInput, Stars } from './Stars.jsx';

const STATUS_TEXT = {
  pending: 'Waiting for approval. It will appear on the Reviews page once approved.',
  published: 'Published on the Reviews page.',
  hidden: "Not shown publicly. Edit it and we'll take another look.",
};

/** Lets a paying subscriber write or edit their one review. */
export default function ReviewPanel({ defaultName }) {
  const [state, setState] = useState(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ rating: 0, title: '', body: '', displayName: defaultName, country: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/reviews/mine')
      .then((d) => {
        setState(d);
        if (d.review) setForm({ rating: d.review.rating, title: d.review.title, body: d.review.body, displayName: d.review.displayName, country: d.review.country || '' });
      })
      .catch(() => setState({ eligible: false, review: null }));
  }, []);

  if (!state || !state.eligible) return null;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!form.rating) return setError('Choose a star rating.');
    setBusy(true);
    try {
      const { review } = await api('/reviews/mine', { method: 'PUT', body: form });
      setState((s) => ({ ...s, review }));
      setEditing(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (state.review && !editing) {
    return (
      <section className="panel" aria-labelledby="review-h">
        <h2 id="review-h">Your review</h2>
        <Stars value={state.review.rating} />
        <p className="strong small">{state.review.title}</p>
        <p className="muted small">{STATUS_TEXT[state.review.status]}</p>
        <button type="button" className="btn btn-secondary btn-block" onClick={() => setEditing(true)}>Edit review</button>
      </section>
    );
  }

  if (!editing) {
    return (
      <section className="panel" aria-labelledby="review-h">
        <h2 id="review-h">How's it going?</h2>
        <p className="muted small">Your review helps other traders decide. It's marked as coming from a verified subscriber.</p>
        <button type="button" className="btn btn-secondary btn-block" onClick={() => setEditing(true)}>Write a review</button>
      </section>
    );
  }

  return (
    <section className="panel" aria-labelledby="review-h">
      <h2 id="review-h">{state.review ? 'Edit your review' : 'Write a review'}</h2>
      <form className="stack" onSubmit={save} noValidate>
        <StarInput value={form.rating} onChange={(rating) => setForm((f) => ({ ...f, rating }))} />
        <Field id="rv-title" label="Title" maxLength={100} value={form.title} onChange={set('title')} placeholder="Sum it up in a few words" />
        <div className="field">
          <label htmlFor="rv-body">Your experience</label>
          <textarea id="rv-body" className="input textarea" rows={5} maxLength={2000} value={form.body} onChange={set('body')} placeholder="What do you use it for, and what's it like?" />
        </div>
        <Field id="rv-name" label="Name to show" maxLength={40} value={form.displayName} onChange={set('displayName')} hint="First name and last initial works well." />
        <Field id="rv-country" label="Country (optional)" maxLength={40} value={form.country} onChange={set('country')} />
        <Alert>{error}</Alert>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving…' : state.review ? 'Save changes' : 'Submit review'}</button>
        <button type="button" className="btn btn-ghost btn-block" onClick={() => setEditing(false)}>Cancel</button>
        <p className="muted tiny">Reviews are checked before they go live. See <Link to="/reviews">all reviews</Link>.</p>
      </form>
    </section>
  );
}

import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Btn, Empty, Seg } from '../desk/ui/kit.jsx';
import { toast } from '../desk/core/store.js';

const stars = (n) => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);

/* Reviews from paying subscribers wait here until an admin publishes them. */
export default function ReviewsAdmin() {
  const [status, setStatus] = useState('pending');
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    setList(null);
    api(`/admin/reviews?status=${status}`).then((d) => setList(d.reviews)).catch((e) => setError(e.message));
  }, [status]);

  async function set(r, next) {
    setBusy(r.id);
    try {
      await api(`/admin/reviews/${r.id}`, { method: 'POST', body: { status: next } });
      setList((l) => l.filter((x) => x.id !== r.id));
      toast(next === 'published' ? 'Review published on the website' : next === 'hidden' ? 'Review hidden' : 'Moved back to waiting', 'buy');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="dk-screen">
      <Seg value={status} onChange={setStatus} label="Review status" options={[['pending', 'Waiting'], ['published', 'Published'], ['hidden', 'Hidden']]} />
      {error && <p className="dk-err" role="alert">{error}</p>}
      {!list ? <p className="muted">Loading…</p> : !list.length ? (
        <div className="panel"><Empty icon="star" title={status === 'pending' ? 'No reviews waiting' : status === 'published' ? 'Nothing published yet' : 'No hidden reviews'}>
          {status === 'pending' ? 'New reviews from subscribers land here before they appear on the website.' : 'Reviews you publish appear on the Reviews page.'}
        </Empty></div>
      ) : (
        <div className="adm-reviews">
          {list.map((r) => (
            <article key={r.id} className="panel adm-review">
              <header>
                <span className="adm-stars" aria-label={`${r.rating} out of 5`}>{stars(r.rating)}</span>
                <small className="muted">{new Date(r.createdAt).toLocaleDateString()}</small>
              </header>
              <h3>{r.title}</h3>
              <p>{r.body}</p>
              <small className="muted">{r.displayName}{r.country ? `, ${r.country}` : ''} · {r.email}</small>
              <div className="dk-btnrow">
                {status !== 'published' && <Btn small kind="primary" disabled={busy === r.id} onClick={() => set(r, 'published')}>Publish</Btn>}
                {status !== 'hidden' && <Btn small kind="ghost" disabled={busy === r.id} onClick={() => set(r, 'hidden')}>Hide</Btn>}
                {status !== 'pending' && <Btn small kind="ghost" disabled={busy === r.id} onClick={() => set(r, 'pending')}>Back to waiting</Btn>}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

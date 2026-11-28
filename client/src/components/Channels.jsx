import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import { Alert, Spinner } from './ui.jsx';

/** Loads GET /api/delivery and, while `watching`, re-checks every 3 s (e.g. while the user is in Telegram). */
export function useDelivery() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [watching, setWatching] = useState(false);
  const stopAt = useRef(0);

  const load = useCallback(async () => {
    try {
      const s = await api('/delivery');
      setStatus(s);
      return s;
    } catch (err) {
      setError(err);
      return null;
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!watching) return undefined;
    const t = setInterval(async () => {
      const s = await load();
      if (s?.telegram.joined || Date.now() > stopAt.current) setWatching(false);
    }, 3000);
    return () => clearInterval(t);
  }, [watching, load]);

  // Also re-check when the user comes back to this tab from Telegram.
  useEffect(() => {
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const watch = () => {
    stopAt.current = Date.now() + 5 * 60 * 1000;
    setWatching(true);
  };
  return { status, setStatus, error, reload: load, watch, watching };
}

function StatusBadge({ ok, children }) {
  return <span className={`pill ${ok ? 'pill-up' : ''}`}>{ok && <Icon name="check" size={14} strokeWidth={2.6} />} {children}</span>;
}

// Generic icons (not the companies' logos). Swap in official brand assets if you like.
function TelegramMark() {
  return (
    <span className="ch-mark ch-telegram" aria-hidden="true">
      <Icon name="send" size={22} />
    </span>
  );
}
function DiscordMark() {
  return (
    <span className="ch-mark ch-discord" aria-hidden="true">
      <Icon name="chat" size={22} />
    </span>
  );
}

export function TelegramCard({ s, onChange, watch, watching }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);

  async function connect() {
    setError('');
    setBusy(true);
    // Open the tab synchronously so pop-up blockers allow it, then point it at the bot.
    const win = window.open('', '_blank');
    try {
      const { url } = await api('/delivery/telegram/start', { method: 'POST' });
      if (win) win.location.href = url;
      else window.location.href = url;
      watch();
    } catch (err) {
      win?.close();
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function newLink() {
    setError('');
    try {
      onChange(await api('/delivery/telegram/invite', { method: 'POST' }));
      watch();
    } catch (err) {
      setError(err.message);
    }
  }
  async function disconnect() {
    setError('');
    try {
      onChange(await api('/delivery/telegram', { method: 'DELETE' }));
      setConfirming(false);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <article className={`panel channel ${s.joined ? 'is-done' : ''}`}>
      <header className="channel-head">
        <TelegramMark />
        <div>
          <h3>Telegram</h3>
          <p className="muted small">Private signals channel</p>
        </div>
        {s.joined ? <StatusBadge ok>Joined</StatusBadge> : s.linked ? <StatusBadge>1 step left</StatusBadge> : null}
      </header>

      {!s.enabled && <p className="muted small">Telegram isn't available yet.</p>}

      {s.enabled && !s.linked && (
        <>
          <ol className="channel-steps">
            <li>Press <strong>Connect Telegram</strong>. Telegram opens.</li>
            <li>Press <strong>Start</strong> in our bot.</li>
            <li>Tap the join button it sends you. You're approved automatically.</li>
          </ol>
          {watching ? (
            <div className="pay-wait">
              <Spinner />
              <p className="small">Waiting for you to press <strong>Start</strong> in Telegram… <button type="button" className="link-btn" onClick={connect}>Open again</button></p>
            </div>
          ) : (
            <button type="button" className="btn btn-primary btn-block" onClick={connect} disabled={busy}>
              {busy ? 'Opening Telegram…' : 'Connect Telegram'}
            </button>
          )}
        </>
      )}

      {s.enabled && s.linked && !s.joined && (
        <>
          <p className="small">
            Connected as <strong>{s.username || 'your Telegram account'}</strong>. Now request to join. You'll be let in automatically.
          </p>
          {s.inviteLink && (
            <a className="btn btn-primary btn-block" href={s.inviteLink} target="_blank" rel="noopener noreferrer" onClick={watch}>
              Join the signals channel
            </a>
          )}
          <p className="muted tiny">
            The link only works for your Telegram account. Not working? <button type="button" className="link-btn" onClick={newLink}>Get a new link</button>
          </p>
        </>
      )}

      {s.enabled && s.joined && (
        <p className="small">
          You're in as <strong>{s.username || 'your Telegram account'}</strong>. Signals arrive in the channel. Turn on notifications so you don't miss one.
        </p>
      )}

      {s.enabled && s.linked && (
        confirming ? (
          <div className="stack-tight">
            <Alert tone="info">This takes {s.username || 'this account'} out of the channel. You can connect another Telegram account afterwards.</Alert>
            <div className="row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={disconnect}>Yes, disconnect</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" className="link-btn channel-change" onClick={() => setConfirming(true)}>Use a different Telegram account</button>
        )
      )}
      <Alert>{error}</Alert>
    </article>
  );
}

export function DiscordCard({ s, onChange }) {
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);

  async function disconnect() {
    setError('');
    try {
      onChange(await api('/delivery/discord', { method: 'DELETE' }));
      setConfirming(false);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <article className={`panel channel ${s.joined ? 'is-done' : ''}`}>
      <header className="channel-head">
        <DiscordMark />
        <div>
          <h3>Discord</h3>
          <p className="muted small">Private signals server</p>
        </div>
        {s.joined && <StatusBadge ok>Joined</StatusBadge>}
      </header>

      {!s.enabled && <p className="muted small">Discord isn't available yet.</p>}

      {s.enabled && !s.linked && (
        <>
          <ol className="channel-steps">
            <li>Press <strong>Connect Discord</strong> and sign in to Discord.</li>
            <li>Press <strong>Authorize</strong>.</li>
            <li>You're added to our server with the Subscriber role.</li>
          </ol>
          <a className="btn btn-primary btn-block" href="/api/delivery/discord/start">Connect Discord</a>
        </>
      )}

      {s.enabled && s.linked && (
        <>
          <p className="small">
            You're in as <strong>{s.username || 'your Discord account'}</strong> with the Subscriber role. Signals arrive in the members-only channels.
          </p>
          {s.serverUrl && (
            <a className="btn btn-secondary btn-block" href={s.serverUrl} target="_blank" rel="noopener noreferrer">Open the server</a>
          )}
          {confirming ? (
            <div className="stack-tight">
              <Alert tone="info">This removes the Subscriber role from {s.username || 'this account'}.</Alert>
              <div className="row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={disconnect}>Yes, disconnect</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className="link-btn channel-change" onClick={() => setConfirming(true)}>Use a different Discord account</button>
          )}
        </>
      )}
      <Alert>{error}</Alert>
    </article>
  );
}

import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { DiscordCard, TelegramCard, useDelivery } from '../components/Channels.jsx';
import { Alert, CardPage, Spinner } from '../components/ui.jsx';

const ERRORS = {
  discord_cancelled: 'Discord sign-in was cancelled. Press Connect Discord to try again.',
  discord_expired: 'That Discord sign-in expired. Press Connect Discord to try again.',
  discord_in_use: 'That Discord account is already connected to another subscription. Use a different Discord account.',
  discord_failed: "We couldn't add you to the Discord server. Try again, or contact support if it keeps happening.",
  discord_unavailable: "Discord isn't available yet.",
};

export default function Connect() {
  const { refresh, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { status, setStatus, error, watch, watching } = useDelivery();
  const [notice] = useState(params.get('discord') === 'connected' ? "Discord connected. You've been added to the server." : '');
  const anyLinked = status && (status.telegram.linked || status.discord.linked);

  // Keep the app's idea of "next step" in sync once something gets linked.
  useEffect(() => {
    if (anyLinked) refresh();
  }, [anyLinked, refresh]);

  async function finish() {
    await refresh();
    navigate('/dashboard', { replace: true });
  }

  return (
    <CardPage step={4} wide onSignOut={logout}>
      <div className="stack-tight">
        <h1>Where do you want your signals?</h1>
        <p className="muted">Connect one or both. You can change this any time from your subscription page.</p>
      </div>

      <Alert tone="success">{notice}</Alert>
      <Alert>{ERRORS[params.get('error')] || (error && error.message)}</Alert>

      {!status ? (
        <Spinner label="Loading" />
      ) : (
        <div className="channels">
          <TelegramCard s={status.telegram} onChange={setStatus} watch={watch} watching={watching} />
          <DiscordCard s={status.discord} onChange={setStatus} />
        </div>
      )}

      <div className="stack-tight">
        <button type="button" className="btn btn-primary btn-lg btn-block" onClick={finish} disabled={!anyLinked}>
          {anyLinked ? 'Done, go to my subscription' : 'Connect at least one to continue'}
        </button>
        {!anyLinked && (
          <Link to="/dashboard" className="center small">Skip for now</Link>
        )}
      </div>
    </CardPage>
  );
}

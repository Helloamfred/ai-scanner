import { Router } from 'express';
import { config } from '../config.js';
import { ah, HttpError, randomToken, safeEqual } from '../lib/util.js';
import { requirePaidDevice } from '../middleware/guards.js';
import { discord } from '../services/discord.js';
import {
  connectDiscord,
  deliveryStatus,
  disconnect,
  handleTelegramUpdate,
  refreshTelegramInvite,
  startTelegramLink,
} from '../services/delivery.js';
import { logEvent } from '../services/sessions.js';

export const deliveryRouter = Router();
const DISCORD_STATE = 'discord_state';

// Telegram calls this for every bot update. Telegram signs it with our secret header.
deliveryRouter.post(
  '/telegram/webhook',
  ah(async (req, res) => {
    const secret = req.get('x-telegram-bot-api-secret-token') || '';
    if (!config.channels.telegram || !safeEqual(secret, config.telegram.webhookSecret)) return res.status(401).end();
    try {
      await handleTelegramUpdate(req.body || {});
    } catch (err) {
      console.error('[telegram webhook]', err.message); // always 200, or Telegram keeps retrying
    }
    res.json({ ok: true });
  }),
);

// Everything below: signed in + verified + paid + on the activated device.
deliveryRouter.get('/', ...requirePaidDevice, ah(async (req, res) => res.json(await deliveryStatus(req.user.id))));

deliveryRouter.post(
  '/telegram/start',
  ...requirePaidDevice,
  ah(async (req, res) => {
    if (!config.channels.telegram) throw new HttpError(503, 'CHANNEL_UNAVAILABLE', 'Telegram is not set up yet.');
    res.json({ url: await startTelegramLink(req.user.id) });
  }),
);

deliveryRouter.post(
  '/telegram/invite',
  ...requirePaidDevice,
  ah(async (req, res) => {
    const status = await deliveryStatus(req.user.id);
    if (!status.telegram.linked) throw new HttpError(400, 'NOT_LINKED', 'Connect your Telegram account first.');
    await refreshTelegramInvite(req.user.id);
    res.json(await deliveryStatus(req.user.id));
  }),
);

deliveryRouter.delete(
  '/:channel',
  ...requirePaidDevice,
  ah(async (req, res) => {
    if (!['telegram', 'discord'].includes(req.params.channel)) throw new HttpError(404, 'NOT_FOUND', 'Unknown channel.');
    await disconnect(req.user.id, req.params.channel);
    await logEvent(req, `disconnect_${req.params.channel}`, { userId: req.user.id });
    res.json(await deliveryStatus(req.user.id));
  }),
);

deliveryRouter.get('/discord/start', ...requirePaidDevice, (req, res) => {
  if (!config.channels.discord) return res.redirect(303, `${config.appUrl}/connect?error=discord_unavailable`);
  const state = randomToken(16);
  res.cookie(DISCORD_STATE, state, { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 10 * 60 * 1000, path: '/api/delivery/discord' });
  res.redirect(discord.authUrl(state));
});

deliveryRouter.get(
  '/discord/callback',
  ...requirePaidDevice,
  ah(async (req, res) => {
    const back = (q) => res.redirect(303, `${config.appUrl}/connect?${q}`);
    const saved = req.cookies?.[DISCORD_STATE];
    res.clearCookie(DISCORD_STATE, { path: '/api/delivery/discord' });
    if (req.query.error) return back('error=discord_cancelled');
    if (!saved || !req.query.state || !safeEqual(saved, String(req.query.state)) || !req.query.code) return back('error=discord_expired');
    try {
      await connectDiscord(req.user.id, String(req.query.code));
    } catch (err) {
      console.error('[discord]', err.message);
      return back(err.code === 'ACCOUNT_IN_USE' ? 'error=discord_in_use' : 'error=discord_failed');
    }
    await logEvent(req, 'connect_discord', { userId: req.user.id });
    back('discord=connected');
  }),
);

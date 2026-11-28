import { config } from '../config.js';
import { query } from '../db.js';
import { HttpError, randomToken, sha256 } from '../lib/util.js';
import { getSubscription, isSubscriptionActive } from './access.js';
import { discord } from './discord.js';
import { handleTelegramCallback } from './execution.js';
import { telegram } from './telegram.js';

export async function getLinks(userId) {
  const { rows } = await query(`SELECT * FROM delivery_links WHERE user_id = $1`, [userId]);
  return Object.fromEntries(rows.map((r) => [r.channel, r]));
}

export async function hasAnyLink(userId) {
  const { rows } = await query(`SELECT 1 FROM delivery_links WHERE user_id = $1 LIMIT 1`, [userId]);
  return rows.length > 0;
}

export const anyChannelEnabled = () => config.channels.telegram || config.channels.discord;

export async function deliveryStatus(userId) {
  const links = await getLinks(userId);
  const tg = links.telegram;
  const dc = links.discord;
  return {
    telegram: {
      enabled: config.channels.telegram,
      linked: Boolean(tg),
      username: tg?.username || null,
      joined: Boolean(tg?.joined),
      inviteLink: tg && !tg.joined ? tg.invite_link : null,
      botUrl: config.telegram.botUsername ? `https://t.me/${config.telegram.botUsername}` : null,
    },
    discord: {
      enabled: config.channels.discord,
      linked: Boolean(dc),
      username: dc?.username || null,
      joined: Boolean(dc?.joined),
      serverUrl: config.channels.discord ? discord.serverUrl() : null,
    },
  };
}

// ---------------------------------------------------------------------------
// Telegram
// ---------------------------------------------------------------------------
export async function startTelegramLink(userId) {
  const code = randomToken(18); // base64url: allowed in Telegram's ?start= parameter
  await query(`INSERT INTO telegram_link_codes (code_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '30 minutes')`, [sha256(code), userId]);
  return `https://t.me/${config.telegram.botUsername}?start=${code}`;
}

async function ensureInvite(userId) {
  const { rows } = await query(`SELECT invite_link FROM delivery_links WHERE user_id = $1 AND channel = 'telegram'`, [userId]);
  if (rows[0]?.invite_link) return rows[0].invite_link;
  const link = await telegram.createJoinLink(`sub-${userId.slice(0, 8)}`);
  await query(`UPDATE delivery_links SET invite_link = $2 WHERE user_id = $1 AND channel = 'telegram'`, [userId, link.invite_link]);
  return link.invite_link;
}

export async function refreshTelegramInvite(userId) {
  await query(`UPDATE delivery_links SET invite_link = NULL WHERE user_id = $1 AND channel = 'telegram'`, [userId]);
  return ensureInvite(userId);
}

async function userIsActive(userId) {
  return isSubscriptionActive(await getSubscription(userId));
}

async function handleStart(message) {
  const from = message.from;
  const dm = message.chat.id;
  const code = (message.text || '').trim().split(/\s+/)[1];
  if (!code) {
    await telegram.sendMessage(dm, `Hi! To get the signals, sign in and connect Telegram here:`, { text: 'Open the website', url: `${config.appUrl}/connect` });
    return;
  }
  const { rows } = await query(
    `UPDATE telegram_link_codes SET used_at = now()
      WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [sha256(code)],
  );
  const userId = rows[0]?.user_id;
  if (!userId) {
    await telegram.sendMessage(dm, 'This connect link has expired. Go back to the website and press "Connect Telegram" again.', {
      text: 'Back to the website',
      url: `${config.appUrl}/connect`,
    });
    return;
  }
  if (!(await userIsActive(userId))) {
    await telegram.sendMessage(dm, "Your plan isn't active, so we can't add you to the signals channel yet.", { text: 'Choose a plan', url: `${config.appUrl}/plans` });
    return;
  }
  const taken = await query(`SELECT user_id FROM delivery_links WHERE channel = 'telegram' AND external_id = $1`, [String(from.id)]);
  if (taken.rows[0] && taken.rows[0].user_id !== userId) {
    await telegram.sendMessage(dm, 'This Telegram account is already connected to another subscription. Each subscription needs its own Telegram account.');
    return;
  }

  // Switching to a different Telegram account: take the old one out of the channel first.
  const previous = (await getLinks(userId)).telegram;
  if (previous && previous.external_id !== String(from.id) && previous.joined) {
    await telegram.remove(previous.external_id).catch((err) => console.error('[telegram]', err.message));
  }

  await query(
    `INSERT INTO delivery_links (user_id, channel, external_id, username)
     VALUES ($1, 'telegram', $2, $3)
     ON CONFLICT (user_id, channel) DO UPDATE SET
       external_id = EXCLUDED.external_id, username = EXCLUDED.username,
       joined = CASE WHEN delivery_links.external_id = EXCLUDED.external_id THEN delivery_links.joined ELSE false END,
       invite_link = CASE WHEN delivery_links.external_id = EXCLUDED.external_id THEN delivery_links.invite_link ELSE NULL END,
       linked_at = now(), removed_at = NULL`,
    [userId, String(from.id), from.username ? `@${from.username}` : from.first_name || null],
  );
  await query(`INSERT INTO auth_events (user_id, type) VALUES ($1, 'connect_telegram')`, [userId]);
  const invite = await ensureInvite(userId);
  await telegram.sendMessage(
    dm,
    "You're connected. Tap below to request to join the signals channel. You'll be approved automatically. This link only works for your Telegram account.",
    { text: 'Join the signals channel', url: invite },
  );
}

async function handleJoinRequest(req) {
  if (String(req.chat.id) !== String(config.telegram.chatId)) return;
  const tgId = String(req.from.id);
  const { rows } = await query(`SELECT user_id FROM delivery_links WHERE channel = 'telegram' AND external_id = $1`, [tgId]);
  const userId = rows[0]?.user_id;
  if (userId && (await userIsActive(userId))) {
    await telegram.approve(tgId);
    await query(`UPDATE delivery_links SET joined = true, joined_at = now(), removed_at = NULL WHERE user_id = $1 AND channel = 'telegram'`, [userId]);
    await query(`INSERT INTO auth_events (user_id, type) VALUES ($1, 'join_telegram')`, [userId]);
    return;
  }
  await telegram.decline(tgId);
  if (req.user_chat_id) {
    await telegram
      .sendMessage(req.user_chat_id, 'The signals channel is for active subscribers. Subscribe or connect your Telegram account on the website.', {
        text: 'Go to the website',
        url: config.appUrl,
      })
      .catch(() => {});
  }
}

export async function handleTelegramUpdate(update) {
  if (update.message?.text?.startsWith('/start') && update.message.chat?.type === 'private') return handleStart(update.message);
  if (update.chat_join_request) return handleJoinRequest(update.chat_join_request);
  if (update.callback_query) return handleTelegramCallback(update.callback_query);
}

// ---------------------------------------------------------------------------
// Discord
// ---------------------------------------------------------------------------
export async function connectDiscord(userId, code) {
  const accessToken = await discord.exchange(code);
  const me = await discord.me(accessToken);
  const taken = await query(`SELECT user_id FROM delivery_links WHERE channel = 'discord' AND external_id = $1`, [me.id]);
  if (taken.rows[0] && taken.rows[0].user_id !== userId) {
    throw new HttpError(409, 'ACCOUNT_IN_USE', 'That Discord account is already connected to another subscription.');
  }
  const previous = (await getLinks(userId)).discord;
  if (previous && previous.external_id !== me.id && previous.joined) {
    await discord.removeRole(previous.external_id).catch((err) => console.error('[discord]', err.message));
  }
  await discord.grant(me.id, accessToken);
  await query(
    `INSERT INTO delivery_links (user_id, channel, external_id, username, joined, joined_at)
     VALUES ($1, 'discord', $2, $3, true, now())
     ON CONFLICT (user_id, channel) DO UPDATE SET
       external_id = EXCLUDED.external_id, username = EXCLUDED.username, joined = true,
       joined_at = now(), linked_at = now(), removed_at = NULL`,
    [userId, me.id, me.username],
  );
}

// ---------------------------------------------------------------------------
// Removing access
// ---------------------------------------------------------------------------
async function revokeLink(link) {
  if (link.channel === 'telegram' && config.channels.telegram) await telegram.remove(link.external_id);
  if (link.channel === 'discord' && config.channels.discord) await discord.removeRole(link.external_id);
  await query(`UPDATE delivery_links SET joined = false, removed_at = now() WHERE id = $1`, [link.id]);
  await query(`INSERT INTO auth_events (user_id, type) VALUES ($1, $2)`, [link.user_id, `removed_${link.channel}`]);
}

export async function disconnect(userId, channel) {
  const link = (await getLinks(userId))[channel];
  if (!link) return;
  if (link.joined) await revokeLink(link);
  await query(`DELETE FROM delivery_links WHERE id = $1`, [link.id]);
}

/** Takes everyone whose plan has ended out of the channel / server. Runs on a timer. */
export async function sweepExpired() {
  const { rows } = await query(
    `SELECT d.* FROM delivery_links d
       LEFT JOIN subscriptions s ON s.user_id = d.user_id
      WHERE d.joined
        AND (s.user_id IS NULL
             OR s.status NOT IN ('active', 'trialing')
             OR (s.current_period_end IS NOT NULL AND s.current_period_end <= now()))`,
  );
  let removed = 0;
  for (const link of rows) {
    try {
      await revokeLink(link);
      removed += 1;
    } catch (err) {
      console.error(`[delivery] couldn't remove ${link.channel} ${link.external_id}:`, err.message);
    }
  }
  return removed;
}

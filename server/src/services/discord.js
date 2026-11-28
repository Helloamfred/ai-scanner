// Discord OAuth2 + bot calls: https://discord.com/developers/docs
import crypto from 'node:crypto';
import { config } from '../config.js';

const API = 'https://discord.com/api/v10';
const bot = () => ({ Authorization: `Bot ${config.discord.botToken}` });
export const discordRedirectUri = () => `${config.appUrl}/api/delivery/discord/callback`;

export const discord = {
  serverUrl: () => `https://discord.com/channels/${config.discord.guildId}`,

  authUrl: (state) =>
    'https://discord.com/oauth2/authorize?' +
    new URLSearchParams({
      client_id: config.discord.clientId,
      response_type: 'code',
      redirect_uri: discordRedirectUri(),
      scope: 'identify guilds.join',
      state,
      prompt: 'consent',
    }),

  async exchange(code) {
    const res = await fetch(`${API}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.discord.clientId,
        client_secret: config.discord.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: discordRedirectUri(),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(`Discord token exchange failed (${res.status})`);
    return data.access_token;
  },

  async me(accessToken) {
    const res = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) throw new Error(`Discord profile failed (${res.status})`);
    return { id: data.id, username: data.global_name || data.username };
  },

  /** Adds the user to your server with the subscriber role, or just adds the role if they're already in. */
  async grant(userId, accessToken) {
    const { guildId, roleId } = config.discord;
    const res = await fetch(`${API}/guilds/${guildId}/members/${userId}`, {
      method: 'PUT',
      headers: { ...bot(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: accessToken, roles: [roleId] }),
    });
    if (res.status === 201) return;
    if (res.status === 204) return discord.addRole(userId); // already a member
    throw new Error(`Discord add member failed (${res.status})`);
  },

  async addRole(userId) {
    const { guildId, roleId } = config.discord;
    const res = await fetch(`${API}/guilds/${guildId}/members/${userId}/roles/${roleId}`, { method: 'PUT', headers: bot() });
    if (res.status !== 204) throw new Error(`Discord add role failed (${res.status})`);
  },

  /** Direct message with buttons. Works because the user shares our server with the bot. */
  async dm(userId, content, components = []) {
    const ch = await fetch(`${API}/users/@me/channels`, {
      method: 'POST',
      headers: { ...bot(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient_id: userId }),
    });
    const channel = await ch.json().catch(() => ({}));
    if (!ch.ok || !channel.id) throw new Error(`Discord DM channel failed (${ch.status})`);
    const res = await fetch(`${API}/channels/${channel.id}/messages`, {
      method: 'POST',
      headers: { ...bot(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, components }),
    });
    const msg = await res.json().catch(() => ({}));
    if (!res.ok || !msg.id) throw new Error(`Discord DM failed (${res.status})`);
    return { channelId: channel.id, messageId: msg.id };
  },

  /** Post in a server channel (the #signals channel). replyTo makes it a reply to an earlier message. */
  async post(channelId, content, replyTo) {
    const res = await fetch(`${API}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { ...bot(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, ...(replyTo ? { message_reference: { message_id: replyTo, fail_if_not_exists: false } } : {}) }),
    });
    const msg = await res.json().catch(() => ({}));
    if (!res.ok || !msg.id) throw new Error(`Discord post failed (${res.status})`);
    return msg.id;
  },

  async editMessage(channelId, messageId, content) {
    const res = await fetch(`${API}/channels/${channelId}/messages/${messageId}`, {
      method: 'PATCH',
      headers: { ...bot(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, components: [] }),
    });
    if (!res.ok) throw new Error(`Discord edit failed (${res.status})`);
  },

  /** Discord signs every interaction (button click) with Ed25519. */
  verifyInteraction(rawBody, signatureHex, timestamp) {
    if (!config.discordPublicKey || !signatureHex || !timestamp) return false;
    try {
      const key = crypto.createPublicKey({
        key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(config.discordPublicKey, 'hex')]),
        format: 'der',
        type: 'spki',
      });
      return crypto.verify(null, Buffer.concat([Buffer.from(timestamp), rawBody]), key, Buffer.from(signatureHex, 'hex'));
    } catch {
      return false;
    }
  },

  async removeRole(userId) {
    const { guildId, roleId } = config.discord;
    const res = await fetch(`${API}/guilds/${guildId}/members/${userId}/roles/${roleId}`, { method: 'DELETE', headers: bot() });
    if (res.status !== 204 && res.status !== 404) throw new Error(`Discord remove role failed (${res.status})`);
  },
};

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

import crypto from 'node:crypto';

// A Discord-style Ed25519 key pair so we can sign fake button clicks.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const rawPublic = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');

// Turn Telegram + Discord on for this file only (before the app's config loads).
Object.assign(process.env, {
  DISCORD_PUBLIC_KEY: rawPublic,
  TELEGRAM_BOT_TOKEN: '123:test',
  TELEGRAM_BOT_USERNAME: 'ScannerSignalsBot',
  TELEGRAM_CHAT_ID: '-1001234567890',
  TELEGRAM_WEBHOOK_SECRET: 'tg-secret',
  DISCORD_CLIENT_ID: 'dc-client',
  DISCORD_CLIENT_SECRET: 'dc-secret',
  DISCORD_BOT_TOKEN: 'dc-bot',
  DISCORD_GUILD_ID: 'guild1',
  DISCORD_ROLE_ID: 'role1',
});

const { createApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const { runMigrations } = await import('../src/migrate.js');
const { outbox } = await import('../src/services/email.js');
const { sweepExpired } = await import('../src/services/delivery.js');

const app = createApp();
const PASSWORD = 'correct-horse-battery';
const TG = { 'x-telegram-bot-api-secret-token': 'tg-secret' };

// ---- Fake Telegram + Discord ----------------------------------------------
let calls = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
vi.stubGlobal(
  'fetch',
  vi.fn(async (url, opts = {}) => {
    const u = String(url);
    const body = opts.body && typeof opts.body === 'string' && opts.body.startsWith('{') ? JSON.parse(opts.body) : opts.body;
    calls.push({ url: u, method: opts.method || 'GET', body });
    if (u.startsWith('https://api.telegram.org/')) {
      const method = u.split('/').pop();
      if (method === 'sendMessage') return json({ ok: true, result: { message_id: 77 } });
      if (method === 'createChatInviteLink') return json({ ok: true, result: { invite_link: 'https://t.me/+personal123', creates_join_request: true } });
      return json({ ok: true, result: true });
    }
    if (u === 'https://discord.com/api/v10/oauth2/token') return json({ access_token: 'user-access', token_type: 'Bearer' });
    if (u === 'https://discord.com/api/v10/users/@me') return json({ id: 'disc-1', username: 'trader', global_name: 'Trader K' });
    if (u.includes('/guilds/guild1/members/')) return new Response(null, { status: opts.method === 'PUT' && !u.includes('/roles/') ? 201 : 204 });
    if (u.endsWith('/users/@me/channels')) return json({ id: 'dm-chan' });
    if (u.endsWith('/channels/dm-chan/messages')) return json({ id: 'dm-msg', channel_id: 'dm-chan' });
    if (u.includes('/channels/dm-chan/messages/dm-msg')) return json({ id: 'dm-msg' });
    throw new Error(`Unexpected fetch: ${u}`);
  }),
);
const tgCalls = (method) => calls.filter((c) => c.url.endsWith(`/${method}`));

async function subscriber(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({ email, password: PASSWORD }).expect(201);
  const code = [...outbox].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1];
  await agent.post('/api/auth/verify').send({ code }).expect(200);
  await agent.post('/api/billing/mock/pay').send({ plan: 'quarterly' }).expect(200);
  await agent.post('/api/devices/activate').expect(200);
  return agent;
}

const startUpdate = (fromId, code) => ({
  update_id: 1,
  message: { message_id: 1, from: { id: fromId, username: `user${fromId}` }, chat: { id: fromId, type: 'private' }, text: `/start ${code}` },
});
const joinUpdate = (fromId) => ({
  update_id: 2,
  chat_join_request: { chat: { id: -1001234567890 }, from: { id: fromId }, user_chat_id: fromId, date: 0 },
});

beforeAll(async () => {
  await runMigrations({ log: false });
});
beforeEach(async () => {
  calls = [];
  outbox.length = 0;
  await pool.query('TRUNCATE users, auth_events, signals RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await pool.end();
});

describe('Telegram', () => {
  it('sends paid users to connect, links their Telegram, and approves only them', async () => {
    const agent = await subscriber('tg@example.com');
    expect((await agent.get('/api/auth/me')).body.next).toBe('connect');

    const { body } = await agent.post('/api/delivery/telegram/start').expect(200);
    expect(body.url).toMatch(/^https:\/\/t\.me\/ScannerSignalsBot\?start=[A-Za-z0-9_-]+$/);
    const code = body.url.split('start=')[1];

    // Unsigned webhook calls are rejected.
    await request(app).post('/api/delivery/telegram/webhook').send(startUpdate(111, code)).expect(401);

    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(startUpdate(111, code)).expect(200);
    expect(tgCalls('createChatInviteLink')[0].body).toMatchObject({ chat_id: '-1001234567890', creates_join_request: true });
    const dm = tgCalls('sendMessage').at(-1).body;
    expect(dm.chat_id).toBe(111);
    expect(dm.reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/+personal123');

    const status = await agent.get('/api/delivery').expect(200);
    expect(status.body.telegram).toMatchObject({ linked: true, joined: false, username: '@user111', inviteLink: 'https://t.me/+personal123' });
    expect((await agent.get('/api/auth/me')).body.next).toBe('dashboard');

    // The subscriber's own join request is approved...
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(joinUpdate(111)).expect(200);
    expect(tgCalls('approveChatJoinRequest')[0].body).toMatchObject({ user_id: 111 });
    expect((await agent.get('/api/delivery')).body.telegram.joined).toBe(true);

    // ...but a friend using the forwarded link is declined.
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(joinUpdate(222)).expect(200);
    expect(tgCalls('declineChatJoinRequest')[0].body).toMatchObject({ user_id: 222 });
  });

  it('only accepts each connect code once, and one Telegram account per subscription', async () => {
    const a = await subscriber('a@example.com');
    const codeA = (await a.post('/api/delivery/telegram/start')).body.url.split('start=')[1];
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(startUpdate(111, codeA)).expect(200);
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(startUpdate(333, codeA)).expect(200);
    expect(tgCalls('sendMessage').at(-1).body.text).toMatch(/expired/);

    const b = await subscriber('b@example.com');
    const codeB = (await b.post('/api/delivery/telegram/start')).body.url.split('start=')[1];
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(startUpdate(111, codeB)).expect(200);
    expect(tgCalls('sendMessage').at(-1).body.text).toMatch(/already connected to another subscription/);
    expect((await b.get('/api/delivery')).body.telegram.linked).toBe(false);
  });
});

describe('Discord', () => {
  it('adds the subscriber to the server with the role', async () => {
    const agent = await subscriber('dc@example.com');
    const start = await agent.get('/api/delivery/discord/start').expect(302);
    const auth = new URL(start.headers.location);
    expect(auth.origin + auth.pathname).toBe('https://discord.com/oauth2/authorize');
    expect(auth.searchParams.get('scope')).toBe('identify guilds.join');
    const state = auth.searchParams.get('state');

    const bad = await agent.get('/api/delivery/discord/callback?code=x&state=wrong').expect(303);
    expect(bad.headers.location).toMatch(/error=discord_expired/);

    const start2 = await agent.get('/api/delivery/discord/start').expect(302);
    const state2 = new URL(start2.headers.location).searchParams.get('state');
    expect(state2).not.toBe(state);
    const ok = await agent.get(`/api/delivery/discord/callback?code=abc&state=${state2}`).expect(303);
    expect(ok.headers.location).toMatch(/discord=connected/);
    const put = calls.find((c) => c.url.endsWith('/guilds/guild1/members/disc-1') && c.method === 'PUT');
    expect(put.body).toMatchObject({ access_token: 'user-access', roles: ['role1'] });

    const status = await agent.get('/api/delivery').expect(200);
    expect(status.body.discord).toMatchObject({ linked: true, joined: true, username: 'Trader K' });
  });
});

describe('access ends with the plan', () => {
  it('removes expired subscribers from Telegram and Discord', async () => {
    const agent = await subscriber('exp@example.com');
    const code = (await agent.post('/api/delivery/telegram/start')).body.url.split('start=')[1];
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(startUpdate(444, code));
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(joinUpdate(444));
    const s = new URL((await agent.get('/api/delivery/discord/start')).headers.location).searchParams.get('state');
    await agent.get(`/api/delivery/discord/callback?code=abc&state=${s}`);

    expect(await sweepExpired()).toBe(0); // still active

    await pool.query(`UPDATE subscriptions SET current_period_end = now() - interval '1 minute'`);
    calls = [];
    expect(await sweepExpired()).toBe(2);
    expect(tgCalls('banChatMember')[0].body).toMatchObject({ user_id: 444 });
    expect(tgCalls('unbanChatMember')[0].body).toMatchObject({ user_id: 444, only_if_banned: true });
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/members/disc-1/roles/role1'))).toBe(true);

    // A lapsed member who asks to rejoin is declined until they renew.
    calls = [];
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(joinUpdate(444));
    expect(tgCalls('declineChatJoinRequest')).toHaveLength(1);
  });

  it('keeps unpaid users away from the connect step', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/signup').send({ email: 'free@example.com', password: PASSWORD }).expect(201);
    const code = [...outbox].reverse().find((m) => m.to === 'free@example.com').text.match(/\b(\d{6})\b/)[1];
    await agent.post('/api/auth/verify').send({ code }).expect(200);
    await agent.post('/api/delivery/telegram/start').expect(402);
  });
});

describe('approving trades from Telegram and Discord', () => {
  const ADMIN = { 'x-admin-key': 'test-admin-key' };
  async function withPaperAccount(agent) {
    const { body } = await agent.post('/api/trading/accounts').send({ kind: 'paper' }).expect(201);
    await agent.patch(`/api/trading/accounts/${body.account.id}`).send({ acceptRisk: true, enabled: true }).expect(200);
  }
  const newSignal = (id) =>
    request(app).post('/api/admin/signals').set(ADMIN).send({ externalId: id, pair: 'EURUSD', direction: 'buy', stopLoss: 1.08, takeProfit: 1.09 }).expect(201);

  it('sends Approve/Skip buttons on Telegram and only the owner can press them', async () => {
    const agent = await subscriber('tgx@example.com');
    const code = (await agent.post('/api/delivery/telegram/start')).body.url.split('start=')[1];
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(startUpdate(555, code)).expect(200);
    await withPaperAccount(agent);
    calls = [];
    await newSignal('t1');

    const prompt = tgCalls('sendMessage').find((c) => c.body.chat_id === '555');
    const [approve] = prompt.body.reply_markup.inline_keyboard[0];
    expect(approve.callback_data).toMatch(/^ex:a:[0-9a-f-]{36}$/);

    const press = (fromId) => ({ update_id: 9, callback_query: { id: 'cq1', from: { id: fromId }, data: approve.callback_data } });
    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(press(999)).expect(200);
    expect(tgCalls('answerCallbackQuery').at(-1).body.text).toMatch(/isn't yours/);

    await request(app).post('/api/delivery/telegram/webhook').set(TG).send(press(555)).expect(200);
    expect(tgCalls('answerCallbackQuery').at(-1).body.text).toBe('Order placed.');
    expect(tgCalls('editMessageText').at(-1).body).toMatchObject({ chat_id: '555', message_id: 77 });
    expect((await agent.get('/api/trading/requests')).body.requests[0]).toMatchObject({ status: 'executed', decidedVia: 'telegram' });
  });

  it('accepts signed Discord button clicks and rejects unsigned ones', async () => {
    const agent = await subscriber('dcx@example.com');
    const s = new URL((await agent.get('/api/delivery/discord/start')).headers.location).searchParams.get('state');
    await agent.get(`/api/delivery/discord/callback?code=abc&state=${s}`);
    await withPaperAccount(agent);
    calls = [];
    await newSignal('d1');
    const dm = calls.find((c) => c.url.endsWith('/channels/dm-chan/messages') && c.method === 'POST');
    const customId = dm.body.components[0].components[0].custom_id;

    const send = (payload, sign = true) => {
      const body = JSON.stringify(payload);
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = sign ? crypto.sign(null, Buffer.from(ts + body), privateKey).toString('hex') : '00'.repeat(64);
      return request(app)
        .post('/api/delivery/discord/interactions')
        .set('Content-Type', 'application/json')
        .set('x-signature-ed25519', sig)
        .set('x-signature-timestamp', ts)
        .send(body);
    };
    await send({ type: 1 }, false).expect(401);
    expect((await send({ type: 1 }).expect(200)).body).toEqual({ type: 1 });

    const other = await send({ type: 3, data: { custom_id: customId }, user: { id: 'someone-else' } }).expect(200);
    expect(other.body.data.flags).toBe(64);

    const mine = await send({ type: 3, data: { custom_id: customId }, user: { id: 'disc-1' } }).expect(200);
    expect(mine.body).toEqual({ type: 6 });
    await new Promise((r) => setTimeout(r, 200)); // decision runs right after the reply
    expect((await agent.get('/api/trading/requests')).body.requests[0]).toMatchObject({ status: 'executed', decidedVia: 'discord' });
    expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/channels/dm-chan/messages/dm-msg'))).toBe(true);
  });
});

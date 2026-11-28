import crypto from 'node:crypto';
import express, { Router } from 'express';
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose';
import { config } from '../config.js';
import { tx } from '../db.js';
import { randomToken, safeEqual } from '../lib/util.js';
import { beginLogin } from '../services/login.js';
import { logEvent } from '../services/sessions.js';

export const oauthRouter = Router();

const STATE_COOKIE = 'oauth_state';
const callbackUrl = (provider) => `${config.appUrl}/api/auth/oauth/${provider}/callback`;
const s256 = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url');

const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const appleJwks = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));

async function postForm(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${url} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const providers = {
  google: {
    enabled: () => Boolean(config.google.clientId && config.google.clientSecret),
    authUrl: ({ state, verifier }) =>
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: config.google.clientId,
        redirect_uri: callbackUrl('google'),
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: s256(verifier),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }),
    async profile({ code, verifier }) {
      const tokens = await postForm('https://oauth2.googleapis.com/token', {
        code,
        client_id: config.google.clientId,
        client_secret: config.google.clientSecret,
        redirect_uri: callbackUrl('google'),
        grant_type: 'authorization_code',
        code_verifier: verifier,
      });
      const { payload } = await jwtVerify(tokens.id_token, googleJwks, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: config.google.clientId,
      });
      return { id: payload.sub, email: payload.email, emailVerified: payload.email_verified === true };
    },
  },

  facebook: {
    enabled: () => Boolean(config.facebook.appId && config.facebook.appSecret),
    authUrl: ({ state }) =>
      'https://www.facebook.com/v19.0/dialog/oauth?' +
      new URLSearchParams({
        client_id: config.facebook.appId,
        redirect_uri: callbackUrl('facebook'),
        state,
        scope: 'email',
        response_type: 'code',
      }),
    async profile({ code }) {
      const tokenRes = await fetch(
        'https://graph.facebook.com/v19.0/oauth/access_token?' +
          new URLSearchParams({
            client_id: config.facebook.appId,
            client_secret: config.facebook.appSecret,
            redirect_uri: callbackUrl('facebook'),
            code,
          }),
      );
      const tokens = await tokenRes.json();
      if (!tokenRes.ok) throw new Error(`facebook token -> ${JSON.stringify(tokens)}`);
      const proof = crypto.createHmac('sha256', config.facebook.appSecret).update(tokens.access_token).digest('hex');
      const meRes = await fetch(
        'https://graph.facebook.com/v19.0/me?' +
          new URLSearchParams({ fields: 'id,email', access_token: tokens.access_token, appsecret_proof: proof }),
      );
      const me = await meRes.json();
      if (!meRes.ok) throw new Error(`facebook me -> ${JSON.stringify(me)}`);
      // Facebook doesn't promise the email is verified, so we never auto-link on it.
      return { id: me.id, email: me.email, emailVerified: false };
    },
  },

  apple: {
    enabled: () => Boolean(config.apple.clientId && config.apple.teamId && config.apple.keyId && config.apple.privateKey),
    authUrl: ({ state }) =>
      'https://appleid.apple.com/auth/authorize?' +
      new URLSearchParams({
        client_id: config.apple.clientId,
        redirect_uri: callbackUrl('apple'),
        response_type: 'code',
        response_mode: 'form_post', // Apple POSTs back to us
        scope: 'name email',
        state,
      }),
    async profile({ code }) {
      const key = await importPKCS8(config.apple.privateKey, 'ES256');
      const clientSecret = await new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', kid: config.apple.keyId })
        .setIssuer(config.apple.teamId)
        .setIssuedAt()
        .setExpirationTime('5m')
        .setAudience('https://appleid.apple.com')
        .setSubject(config.apple.clientId)
        .sign(key);
      const tokens = await postForm('https://appleid.apple.com/auth/token', {
        client_id: config.apple.clientId,
        client_secret: clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: callbackUrl('apple'),
      });
      const { payload } = await jwtVerify(tokens.id_token, appleJwks, {
        issuer: 'https://appleid.apple.com',
        audience: config.apple.clientId,
      });
      return {
        id: payload.sub,
        email: payload.email,
        emailVerified: payload.email_verified === true || payload.email_verified === 'true',
      };
    },
  },
};

export function enabledProviders() {
  return Object.fromEntries(Object.entries(providers).map(([name, p]) => [name, p.enabled()]));
}

const toLogin = (res, error) => res.redirect(303, `${config.appUrl}/login?error=${encodeURIComponent(error)}`);

oauthRouter.get('/oauth/:provider/start', (req, res) => {
  const name = req.params.provider;
  const provider = providers[name];
  if (!provider || !provider.enabled()) return toLogin(res, 'provider_unavailable');

  const state = randomToken(16);
  const verifier = randomToken(32);
  // Apple returns with a cross-site POST, which only carries SameSite=None cookies.
  const crossSite = name === 'apple';
  res.cookie(STATE_COOKIE, JSON.stringify({ provider: name, state, verifier }), {
    httpOnly: true,
    secure: config.isProd || crossSite,
    sameSite: crossSite ? 'none' : 'lax',
    maxAge: 10 * 60 * 1000,
    path: '/api/auth/oauth',
  });
  res.redirect(provider.authUrl({ state, verifier }));
});

async function findOrCreateUser(providerName, profile) {
  const email = String(profile.email).trim().toLowerCase();
  return tx(async (db) => {
    const linked = await db.query(
      `SELECT u.id, u.email, u.email_verified_at FROM oauth_accounts o JOIN users u ON u.id = o.user_id
        WHERE o.provider = $1 AND o.provider_user_id = $2`,
      [providerName, profile.id],
    );
    if (linked.rows[0]) return { user: linked.rows[0] };

    const trustProvider = profile.emailVerified && !config.requireCodeForSocial;
    const existing = await db.query(`SELECT id, email, email_verified_at FROM users WHERE lower(email) = $1 FOR UPDATE`, [email]);
    let user = existing.rows[0];
    if (user) {
      // The provider doesn't vouch for this email: link only after the account owner confirms the
      // sign-in email, so nobody can take over an account with a social login made on its address.
      if (!profile.emailVerified) return { user, linkMeta: { linkProvider: providerName, linkProviderUserId: profile.id } };
    } else {
      const created = await db.query(
        `INSERT INTO users (email, email_verified_at) VALUES ($1, $2) RETURNING id, email, email_verified_at`,
        [email, trustProvider ? new Date() : null],
      );
      user = created.rows[0];
    }
    await db.query(`INSERT INTO oauth_accounts (user_id, provider, provider_user_id) VALUES ($1, $2, $3)`, [
      user.id,
      providerName,
      profile.id,
    ]);
    return { user };
  });
}

async function handleCallback(req, res) {
  const name = req.params.provider;
  const provider = providers[name];
  const params = req.method === 'POST' ? req.body || {} : req.query;
  let saved = null;
  try {
    saved = JSON.parse(req.cookies?.[STATE_COOKIE] || 'null');
  } catch {
    saved = null;
  }
  res.clearCookie(STATE_COOKIE, { path: '/api/auth/oauth' });

  if (!provider || !provider.enabled()) return toLogin(res, 'provider_unavailable');
  if (params.error) return toLogin(res, 'cancelled');
  if (!saved || saved.provider !== name || !params.state || !safeEqual(saved.state, params.state) || !params.code) {
    return toLogin(res, 'state_mismatch');
  }

  let profile;
  try {
    profile = await provider.profile({ code: String(params.code), verifier: saved.verifier });
  } catch (err) {
    console.error(`[oauth:${name}]`, err.message);
    return toLogin(res, 'oauth_failed');
  }
  if (!profile.email) return toLogin(res, 'no_email');

  let found;
  try {
    found = await findOrCreateUser(name, profile);
  } catch (err) {
    if (err.oauthCode) return toLogin(res, err.oauthCode);
    throw err;
  }
  const { user, linkMeta } = found;
  // Account connected; on a new browser a "Confirm sign-in" email goes out, then 2FA if it's on.
  const { pending } = await beginLogin(req, res, user, { social: name, linkMeta });
  await logEvent(req, `login_${name}`, { userId: user.id, email: user.email });
  // The app reads /api/auth/me and shows "check your email", two-factor, or the next step.
  res.redirect(303, `${config.appUrl}/${pending === 'email' ? 'confirm-login' : pending === '2fa' ? 'two-factor' : ''}`);
}

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
oauthRouter.get('/oauth/:provider/callback', wrap(handleCallback));
oauthRouter.post('/oauth/:provider/callback', express.urlencoded({ extended: false }), wrap(handleCallback));

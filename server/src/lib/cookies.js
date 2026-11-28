import { config } from '../config.js';
import { randomToken } from './util.js';

export const SESSION_COOKIE = 'sid';
export const DEVICE_COOKIE = 'did';

const base = () => ({ httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/' });

export function setSessionCookie(res, token, expires) {
  res.cookie(SESSION_COOKIE, token, { ...base(), expires });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, base());
}

/**
 * Each browser gets a long-lived random, httpOnly device cookie that page scripts can't read.
 * A subscription is locked to the hash of this value.
 * Pass create:false where minting a new one would be wrong (for example on Apple's
 * cross-site POST callback, where the browser does not send our cookies).
 */
export function getDeviceToken(req, res, { create = false } = {}) {
  let token = req.cookies?.[DEVICE_COOKIE];
  if (typeof token === 'string' && token.length >= 32) return token;
  if (!create) return null;
  token = randomToken(32);
  res.cookie(DEVICE_COOKIE, token, { ...base(), maxAge: 1000 * 60 * 60 * 24 * 365 * 5 });
  req.cookies = { ...(req.cookies || {}), [DEVICE_COOKIE]: token };
  return token;
}

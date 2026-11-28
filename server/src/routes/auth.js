import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { query } from '../db.js';
import { getDeviceToken } from '../lib/cookies.js';
import { ah, HttpError, isValidEmail, normalizeEmail, validatePassword } from '../lib/util.js';
import { requireAuth } from '../middleware/guards.js';
import { getAccess } from '../services/access.js';
import { checkVerifyCode, issueResetLink, issueVerifyCode, resetPassword } from '../services/codes.js';
import { createSession, logEvent, revokeSession } from '../services/sessions.js';
import { beginLogin, checkSecondFactor, confirmByCode, confirmByLink, getUser, methodsFor, sendLoginEmail, sendLoginSms } from '../services/login.js';
import { oauthRouter, enabledProviders } from './oauth.js';

export const authRouter = Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => config.isTest,
  message: { error: 'RATE_LIMITED', message: 'Too many attempts. Try again in a few minutes.' },
});

// Compared against when the email doesn't exist, so login takes the same time either way.
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-not-a-password', 12);

async function respondWithAccess(req, res, status = 200) {
  const { rows } = await query(
    `SELECT id, email, email_verified_at, role, (password_hash IS NOT NULL) AS has_password FROM users WHERE id = $1`,
    [req.user.id],
  );
  res.status(status).json(await getAccess(rows[0], getDeviceToken(req, res, { create: true })));
}

/** Half signed in: which step is left, and how the second factor can be given. */
async function pendingAccess(p) {
  const u = await getUser(p.id);
  const [name, domain] = String(u.email).split('@');
  return {
    user: null,
    pending: {
      step: p.pending,
      email: `${name.slice(0, 2)}${'•'.repeat(Math.max(1, name.length - 2))}@${domain}`,
      methods: methodsFor(u),
    },
    next: p.pending === 'email' ? 'confirm-login' : 'two-factor',
  };
}
const needPending = (step) => (req, res, next) => {
  if (!req.pending) return res.status(401).json({ error: 'NOT_PENDING', message: 'Start signing in again.' });
  if (step && req.pending.pending !== step) return res.status(409).json({ error: 'WRONG_STEP', message: 'This step is already done.' });
  next();
};
async function afterStep(req, res) {
  // Re-read the session: either still pending (next step) or fully signed in.
  const { rows } = await query(
    `SELECT s.pending, u.id, u.email, u.email_verified_at, u.role, (u.password_hash IS NOT NULL) AS has_password
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1`,
    [req.sessionId],
  );
  if (rows[0]?.pending) return res.json(await pendingAccess({ ...rows[0], sessionId: req.sessionId }));
  res.json(await getAccess(rows[0], getDeviceToken(req, res, { create: true })));
}
const CODE_ERRORS = {
  invalid: [400, 'INVALID_CODE', "That code isn't right. Check it and try again."],
  expired: [400, 'CODE_EXPIRED', 'That code has expired. Send a new one.'],
  too_many: [429, 'TOO_MANY_ATTEMPTS', 'Too many wrong tries. Start signing in again.'],
  wrong_step: [409, 'WRONG_STEP', 'This step is already done.'],
};
const fail = (e) => {
  const [status, code, msg] = CODE_ERRORS[e] || CODE_ERRORS.invalid;
  throw new HttpError(status, code, msg);
};

// Step 1 (Google/Facebook/Apple on a new browser): the code from the "Confirm sign-in" email…
authRouter.post(
  '/confirm-login',
  limiter,
  needPending('email'),
  ah(async (req, res) => {
    const r = await confirmByCode(req, res, req.sessionId, req.body?.code);
    if (r.error) fail(r.error);
    await afterStep(req, res);
  }),
);
// …or its button, pressed in any browser (an email security scanner can't press it: it's a POST).
authRouter.post(
  '/confirm-login/link',
  limiter,
  ah(async (req, res) => {
    const r = await confirmByLink(req, res, String(req.body?.token || ''));
    if (r.error) throw new HttpError(400, 'LINK_EXPIRED', 'This link has expired or was already used. Sign in again to get a new one.');
    if (r.sameBrowser) return afterStep(req, res);
    res.json({ confirmed: true, sameBrowser: false, next: r.next ? 'two-factor' : 'done' });
  }),
);
authRouter.post(
  '/confirm-login/resend',
  limiter,
  needPending('email'),
  ah(async (req, res) => {
    const u = await getUser(req.pending.id);
    const r = await sendLoginEmail(req, u, req.sessionId, {});
    if (r.throttled) throw new HttpError(429, 'TOO_SOON', 'Wait half a minute before asking for another email.');
    res.json({ sent: true });
  }),
);

// Step 2: two-factor
authRouter.post(
  '/two-factor/sms',
  limiter,
  needPending('2fa'),
  ah(async (req, res) => {
    const r = await sendLoginSms(await getUser(req.pending.id), req.sessionId);
    if (r.error) throw new HttpError(400, 'NO_PHONE', 'Text-message codes are not set up for this account.');
    if (r.throttled) throw new HttpError(429, 'TOO_SOON', 'Wait half a minute before asking for another code.');
    res.json({ sent: true, phone: r.phone });
  }),
);
authRouter.post(
  '/two-factor',
  limiter,
  needPending('2fa'),
  ah(async (req, res) => {
    const method = ['totp', 'sms', 'backup'].includes(req.body?.method) ? req.body.method : 'totp';
    const r = await checkSecondFactor(req, res, req.pending, { method, code: req.body?.code, remember: req.body?.remember === true });
    if (r.error) fail(r.error);
    await afterStep(req, res);
  }),
);

authRouter.get('/providers', (req, res) => {
  res.json({ providers: enabledProviders() });
});

authRouter.get(
  '/me',
  ah(async (req, res) => {
    getDeviceToken(req, res, { create: true });
    if (req.pending) return res.json(await pendingAccess(req.pending));
    if (!req.user) return res.json({ user: null, next: 'login' });
    await respondWithAccess(req, res);
  }),
);

authRouter.post(
  '/signup',
  limiter,
  ah(async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!isValidEmail(email)) throw new HttpError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
    const pwError = validatePassword(password);
    if (pwError) throw new HttpError(400, 'WEAK_PASSWORD', pwError);

    const hash = await bcrypt.hash(password, 12);
    let user;
    try {
      const { rows } = await query(`INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email`, [email, hash]);
      user = rows[0];
    } catch (err) {
      if (err.code === '23505') {
        throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.');
      }
      throw err;
    }
    await createSession(req, res, user.id);
    await issueVerifyCode(user);
    await logEvent(req, 'signup', { userId: user.id, email });
    req.user = user;
    await respondWithAccess(req, res, 201);
  }),
);

authRouter.post(
  '/login',
  limiter,
  ah(async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const { rows } = await query(`SELECT id, email, password_hash, email_verified_at FROM users WHERE lower(email) = $1`, [email]);
    const user = rows[0];
    const ok = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
    if (!user || !user.password_hash || !ok) {
      await logEvent(req, 'login_failed', { userId: user?.id || null, email });
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }
    const { pending, sessionId } = await beginLogin(req, res, user);
    if (!user.email_verified_at && !pending) await issueVerifyCode(user);
    await logEvent(req, 'login', { userId: user.id, email });
    if (pending) {
      req.sessionId = sessionId;
      return afterStep(req, res);
    }
    req.user = user;
    await respondWithAccess(req, res);
  }),
);

authRouter.post(
  '/logout',
  ah(async (req, res) => {
    await revokeSession(req, res);
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/verify',
  limiter,
  requireAuth,
  ah(async (req, res) => {
    if (!req.user.email_verified_at) {
      const code = String(req.body?.code || '').replace(/\D/g, '');
      if (code.length !== 6) throw new HttpError(400, 'INVALID_CODE', 'Enter the 6-digit code.');
      const result = await checkVerifyCode(req.user.id, code);
      if (result === 'invalid') throw new HttpError(400, 'INVALID_CODE', 'That code is not right. Check it and try again.');
      if (result === 'expired') throw new HttpError(400, 'CODE_EXPIRED', 'That code has expired. Send a new one.');
      if (result === 'too_many') throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong tries. Send a new code.');
      await logEvent(req, 'email_verified', { userId: req.user.id });
    }
    await respondWithAccess(req, res);
  }),
);

authRouter.post(
  '/resend-code',
  limiter,
  requireAuth,
  ah(async (req, res) => {
    if (req.user.email_verified_at) return res.json({ ok: true, alreadyVerified: true });
    const result = await issueVerifyCode(req.user);
    if (result.throttled) {
      throw new HttpError(429, 'RESEND_COOLDOWN', `Wait ${result.retryInSeconds}s before asking for another code.`);
    }
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/forgot-password',
  limiter,
  ah(async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (isValidEmail(email)) await issueResetLink(email);
    res.json({ ok: true, message: 'If an account exists for that email, a reset link is on its way.' });
  }),
);

authRouter.post(
  '/reset-password',
  limiter,
  ah(async (req, res) => {
    const pwError = validatePassword(req.body?.password);
    if (pwError) throw new HttpError(400, 'WEAK_PASSWORD', pwError);
    const userId = await resetPassword(req.body?.token || '', req.body.password);
    if (!userId) throw new HttpError(400, 'INVALID_TOKEN', 'This reset link is invalid or has expired.');
    await logEvent(req, 'password_reset', { userId });
    res.json({ ok: true });
  }),
);

authRouter.use(oauthRouter);

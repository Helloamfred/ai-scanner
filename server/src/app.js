import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { billingRouter, stripeWebhook } from './routes/billing.js';
import { devicesRouter } from './routes/devices.js';
import { deliveryRouter } from './routes/delivery.js';
import { meRouter } from './routes/me.js';
import { discordInteractions, tradingRouter } from './routes/trading.js';
import { publicRouter, reviewsRouter } from './routes/public.js';
import { adminRouter } from './routes/admin.js';
import { feedRouter } from './routes/feed.js';
import { securityRouter } from './routes/security.js';
import { scannerRouter } from './routes/scanner.js';
import { loadSession } from './services/sessions.js';

const clientDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');

// Block cross-site form posts / fetches that try to ride on the user's cookies.
function sameOriginOnly(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const fullPath = req.originalUrl.split('?')[0];
  if (/^\/api\/auth\/oauth\/[^/]+\/callback$/.test(fullPath)) return next(); // Apple posts here
  const origin = req.get('origin');
  if (origin && origin !== config.appUrl) {
    return res.status(403).json({ error: 'BAD_ORIGIN', message: 'Request blocked.' });
  }
  next();
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          'font-src': ["'self'", 'https://fonts.gstatic.com'],
          // TradingView widgets (live market prices and charts on /markets).
          'script-src': ["'self'", 'https://s3.tradingview.com'],
          'frame-src': ['https://*.tradingview.com', 'https://*.tradingview-widget.com'],
          // News pictures and X avatars come from the publishers' image servers.
          'img-src': ["'self'", 'data:', 'https:'],
          // The desk and live signal prices: Deriv market data (WebSocket + REST), the admin's own
          // Telegram bot for the MT5 bridge, and Claude for AI reviews (admin's own API key).
          'connect-src': [
            "'self'",
            'wss://*.derivws.com',
            'wss://ws.binaryws.com',
            'https://api.derivws.com',
            'https://api.telegram.org',
            'https://api.anthropic.com',
          ],
          'worker-src': ["'self'"],
          'manifest-src': ["'self'"],
          'form-action': ["'self'", 'https://appleid.apple.com'],
        },
      },
    }),
  );

  // Stripe needs the raw body, so this goes before express.json().
  app.post('/api/billing/webhook', ...stripeWebhook);
  app.post('/api/delivery/discord/interactions', ...discordInteractions);

  // The desk saves its signal book and strategy here, which can be larger than an ordinary request.
  app.use('/api/admin/desk', express.json({ limit: '2mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api', sameOriginOnly, loadSession);

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter);
  app.use('/api/billing', billingRouter);
  app.use('/api/devices', devicesRouter);
  app.use('/api/scanner', scannerRouter);
  app.use('/api/delivery', deliveryRouter);
  app.use('/api/me', meRouter);
  app.use('/api/trading', tradingRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/reviews', reviewsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/security', securityRouter);
  app.use('/api/feed', feedRouter);
  app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND' }));

  // Serve the built React app in production.
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.get('*', (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.status && err.code) return res.status(err.status).json({ error: err.code, message: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'BAD_JSON', message: 'Invalid JSON.' });
    console.error(err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Something went wrong. Please try again.' });
  });

  return app;
}

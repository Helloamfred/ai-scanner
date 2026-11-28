import { Router } from 'express';
import { config } from '../config.js';
import { ah } from '../lib/util.js';
import { requirePaidDevice } from '../middleware/guards.js';
import { openSignals } from '../services/signals.js';

// Everything here needs: signed in + verified + active subscription + this is the activated device.
export const scannerRouter = Router();
scannerRouter.use(...requirePaidDevice);

// Current open signals from your scanner (logged through POST /api/admin/signals), strongest first.
scannerRouter.get(
  '/pairs',
  ah(async (req, res) => {
    res.json({ results: await openSignals(), device: req.device.label });
  }),
);

// "Start a scan": asks your pipeline for a fresh run (if SCAN_WEBHOOK_URL is set) and returns what's open now.
scannerRouter.post(
  '/scan',
  ah(async (req, res) => {
    let requested = false;
    if (config.scanWebhookUrl) {
      requested = true;
      fetch(config.scanWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': config.adminApiKey },
        body: JSON.stringify({ requestedBy: req.user.id, requestedAt: new Date().toISOString() }),
      }).catch((err) => console.error('[scan webhook]', err.message));
    }
    res.status(202).json({ status: requested ? 'requested' : 'current', results: await openSignals() });
  }),
);

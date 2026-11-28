import { createApp } from './app.js';
import { config } from './config.js';
import { runMigrations } from './migrate.js';
import { sweepExpired } from './services/delivery.js';
import { expirePending } from './services/execution.js';
import { telegram } from './services/telegram.js';

await runMigrations();

createApp().listen(config.port, () => {
  console.log(`AI Scanner API listening on :${config.port}`);
  console.log(`App URL: ${config.appUrl}`);
  if (config.mockBilling) console.log('Test payments are ON (MOCK_BILLING). Turn off before launch.');
  console.log(`Signal channels: Telegram ${config.channels.telegram ? 'on' : 'off'}, Discord ${config.channels.discord ? 'on' : 'off'}`);
});

// Point the Telegram bot at this server (safe to repeat on every start).
if (config.channels.telegram) {
  telegram
    .setWebhook()
    .then(() => console.log(`Telegram webhook set: ${telegram.webhookUrl()}`))
    .catch((err) => console.error('[telegram] setWebhook failed:', err.message));
}

// Every 10 minutes, remove people whose plan has ended from the Telegram channel / Discord role.
const sweep = () =>
  sweepExpired()
    .then((n) => n && console.log(`[delivery] removed access for ${n} expired subscriber(s)`))
    .catch((err) => console.error('[delivery] sweep failed:', err.message));
sweep();
setInterval(sweep, 10 * 60 * 1000).unref();

// Every minute, expire trade approvals nobody answered in time.
setInterval(() => expirePending().catch((err) => console.error('[execution] expire failed:', err.message)), 60 * 1000).unref();

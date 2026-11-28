import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
// Load the .env at the repo root (one level above /server), then any /server/.env.
dotenv.config({ path: path.resolve(here, '../../.env') });
dotenv.config({ path: path.resolve(here, '../.env') });

const env = process.env;
const isProd = env.NODE_ENV === 'production';
const isTest = env.NODE_ENV === 'test';

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function money(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const config = {
  isProd,
  isTest,
  port: num(env.PORT, 4000),
  // Public URL people open in the browser. In development this is the Vite dev server.
  appUrl: (env.APP_URL || 'http://localhost:5173').replace(/\/$/, ''),
  databaseUrl: env.DATABASE_URL || 'postgres://scanner:scanner@localhost:5432/ai_scanner',
  databaseSsl: env.DATABASE_SSL === 'true',
  sessionDays: num(env.SESSION_DAYS, 30),

  // Everyone verifies their email with a code, including Google / Facebook / Apple sign-ins.
  // Set to "false" to trust the provider's own email verification instead.
  requireCodeForSocial: env.REQUIRE_EMAIL_CODE_FOR_SOCIAL !== 'false',

  // Secret for /api/admin (your scanner pipeline logs signals there; you moderate reviews there).
  // Leave empty to switch the admin API off.
  adminApiKey: env.ADMIN_API_KEY || '',
  // Accounts with these emails become admins (once their email is verified) and open the admin console
  // instead of the subscriber dashboard. Comma-separated. You can also run: npm run admin:grant -- you@example.com
  adminEmails: (env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  // false = new reviews wait for your approval before they appear on the website.
  reviewsAutoPublish: env.REVIEWS_AUTO_PUBLISH === 'true',
  // Optional: called (POST) when a subscriber presses "Start a scan", to kick off a fresh scan in your pipeline.
  scanWebhookUrl: env.SCAN_WEBHOOK_URL || '',
  maxDeviceSwitches: num(env.MAX_DEVICE_SWITCHES_PER_30_DAYS, 2),

  emailFrom: env.EMAIL_FROM || 'AI Scanner <no-reply@example.com>',
  smtp: {
    host: env.SMTP_HOST || '',
    port: num(env.SMTP_PORT, 587),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
  },

  stripe: {
    secretKey: env.STRIPE_SECRET_KEY || '',
    webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    // Recurring Stripe prices: one billed every 3 months, one billed every year.
    priceQuarterly: env.STRIPE_PRICE_QUARTERLY || '',
    priceYearly: env.STRIPE_PRICE_YEARLY || '',
  },

  // What each plan costs for M-Pesa (KES) and crypto (USD, converted to the coin at payment time).
  // Card prices are whatever the Stripe prices above are set to.
  plans: {
    quarterly: { days: 90, usd: money(env.PRICE_QUARTERLY_USD), kes: money(env.PRICE_QUARTERLY_KES) },
    yearly: { days: 365, usd: money(env.PRICE_YEARLY_USD), kes: money(env.PRICE_YEARLY_KES) },
  },

  // Signal delivery. Telegram: your bot must be an admin of the channel/group with
  // "Invite users via link" and "Ban users" rights.
  telegram: {
    botToken: env.TELEGRAM_BOT_TOKEN || '',
    botUsername: (env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, ''),
    chatId: env.TELEGRAM_CHAT_ID || '', // e.g. -1001234567890
    webhookSecret: env.TELEGRAM_WEBHOOK_SECRET || '',
  },
  // Discord: an application with OAuth2 + a bot in your server that has "Manage Roles"
  // and "Create Instant Invite". The subscriber role must sit below the bot's own role.
  discord: {
    clientId: env.DISCORD_CLIENT_ID || '',
    clientSecret: env.DISCORD_CLIENT_SECRET || '',
    botToken: env.DISCORD_BOT_TOKEN || '',
    guildId: env.DISCORD_GUILD_ID || '',
    roleId: env.DISCORD_ROLE_ID || '',
    // Optional: the text channel where every new signal is posted (e.g. #signals).
    signalsChannelId: env.DISCORD_SIGNALS_CHANNEL_ID || '',
  },

  // Signals whose reward ratio (first target vs stop) is at least this are "code-locked": levels stay
  // hidden while open and each subscriber gets a personal trade code. Below it, signals are free and shown in full.
  premiumMinRR: Number(env.PREMIUM_MIN_RR) > 0 ? Number(env.PREMIUM_MIN_RR) : 2,
  // Automatic execution of signals on subscribers' trading accounts.
  execution: {
    // MetaApi (metaapi.cloud) connects MT4/MT5 accounts. Subscribers type their MT password on
    // MetaApi's own page, so it never touches this server.
    metaapiToken: env.METAAPI_TOKEN || '',
    metaapiRegion: env.METAAPI_REGION || 'new-york',
    // 32-byte key (64 hex chars) used to encrypt broker API tokens (OANDA) in the database.
    encryptionKey: env.ENCRYPTION_KEY || '',
    approvalMinutes: num(env.TRADE_APPROVAL_MINUTES, 5),
    // Deriv trading (subscribers' own Deriv accounts): register an app at api.deriv.com and put its id here.
    // 1089 is Deriv's public testing app id, fine for development.
    derivAppId: env.DERIV_APP_ID || '1089',
    maxAccountsPerUser: num(env.MAX_TRADING_ACCOUNTS_PER_USER, 3),
  },
  // Needed to receive Discord button clicks (Approve / Skip). From the app's General Information page.
  discordPublicKey: env.DISCORD_PUBLIC_KEY || '',

  // Text messages for two-factor codes: africastalking or twilio (empty = print to the log).
  sms: {
    provider: env.SMS_PROVIDER || (env.AT_API_KEY ? 'africastalking' : env.TWILIO_ACCOUNT_SID ? 'twilio' : ''),
    atUsername: env.AT_USERNAME || 'sandbox',
    atApiKey: env.AT_API_KEY || '',
    atSenderId: env.AT_SENDER_ID || '',
    atSandbox: (env.AT_USERNAME || 'sandbox') === 'sandbox',
    twilioSid: env.TWILIO_ACCOUNT_SID || '',
    twilioToken: env.TWILIO_AUTH_TOKEN || '',
    twilioFrom: env.TWILIO_FROM || '',
  },
  // Google / Facebook / Apple sign-ins on a browser we haven't seen get a "Confirm sign-in" email first.
  confirmSocialLogins: env.CONFIRM_SOCIAL_LOGINS !== 'false',

  // M-Pesa Express (STK push) via Safaricom Daraja.
  mpesa: {
    env: env.MPESA_ENV === 'production' ? 'production' : 'sandbox',
    consumerKey: env.MPESA_CONSUMER_KEY || '',
    consumerSecret: env.MPESA_CONSUMER_SECRET || '',
    shortcode: env.MPESA_SHORTCODE || '',
    passkey: env.MPESA_PASSKEY || '',
    // CustomerPayBillOnline (Paybill) or CustomerBuyGoodsOnline (Till).
    transactionType: env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline',
    partyB: env.MPESA_PARTY_B || env.MPESA_SHORTCODE || '', // your Till number when using Buy Goods
    accountReference: env.MPESA_ACCOUNT_REFERENCE || 'AIScanner',
    // Secret part of the callback URL, so nobody else can post fake payment results.
    callbackToken: env.MPESA_CALLBACK_TOKEN || '',
  },

  // Crypto deposits via NOWPayments: each payment gets its own deposit address.
  crypto: {
    apiKey: env.NOWPAYMENTS_API_KEY || '',
    ipnSecret: env.NOWPAYMENTS_IPN_SECRET || '',
    sandbox: env.NOWPAYMENTS_SANDBOX === 'true',
    currencies: (env.CRYPTO_CURRENCIES || 'usdttrc20,btc,eth')
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean),
  },

  google: {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || '',
  },
  facebook: {
    appId: env.FACEBOOK_APP_ID || '',
    appSecret: env.FACEBOOK_APP_SECRET || '',
  },
  apple: {
    clientId: env.APPLE_CLIENT_ID || '', // the Services ID, e.g. com.example.scanner.web
    teamId: env.APPLE_TEAM_ID || '',
    keyId: env.APPLE_KEY_ID || '',
    privateKey: (env.APPLE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  },
};

// "Test payment" button that activates a plan without paying. On by default in development
// (turn off with MOCK_BILLING=false). Never on in production unless ALLOW_MOCK_BILLING=true.
config.mockBilling = isProd ? env.ALLOW_MOCK_BILLING === 'true' : env.MOCK_BILLING !== 'false';

config.channels = {
  telegram: Boolean(config.telegram.botToken && config.telegram.botUsername && config.telegram.chatId && config.telegram.webhookSecret),
  discord: Boolean(config.discord.clientId && config.discord.clientSecret && config.discord.botToken && config.discord.guildId && config.discord.roleId),
};

// Which kinds of trading account subscribers can link.
config.brokers = {
  metaapi: Boolean(config.execution.metaapiToken),
  oanda: /^[0-9a-f]{64}$/i.test(config.execution.encryptionKey),
  // Deriv tokens are stored encrypted too, so the same key switches Deriv on.
  deriv: /^[0-9a-f]{64}$/i.test(config.execution.encryptionKey) && env.DERIV_TRADING !== 'false',
  // Simulated fills for trying the whole flow. Never in production unless explicitly allowed.
  paper: isProd ? env.ALLOW_PAPER_TRADING === 'true' : env.PAPER_TRADING !== 'false',
};

const p = config.plans;
config.methods = {
  stripe: Boolean(config.stripe.secretKey),
  mpesa: Boolean(
    config.mpesa.consumerKey &&
      config.mpesa.consumerSecret &&
      config.mpesa.shortcode &&
      config.mpesa.passkey &&
      config.mpesa.callbackToken &&
      p.quarterly.kes &&
      p.yearly.kes,
  ),
  crypto: Boolean(config.crypto.apiKey && config.crypto.ipnSecret && p.quarterly.usd && p.yearly.usd),
  mock: config.mockBilling,
};

if (isProd && !config.methods.stripe && !config.methods.mpesa && !config.methods.crypto) {
  console.warn('[config] No payment method is configured: subscriptions cannot be purchased.');
}

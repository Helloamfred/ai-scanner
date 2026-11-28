import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false, // tests share one database
    testTimeout: 30000,
    hookTimeout: 30000,
    env: {
      NODE_ENV: 'test',
      STRIPE_SECRET_KEY: '', // card payments are off in tests
      MOCK_BILLING: 'true',
      ADMIN_API_KEY: 'test-admin-key',
      ADMIN_EMAILS: 'boss@example.com',
      ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      PAPER_TRADING: 'true',
      METAAPI_TOKEN: '',
      REVIEWS_AUTO_PUBLISH: 'false',
      SCAN_WEBHOOK_URL: '',
      SMTP_HOST: '',
      // Fake credentials: every call to Safaricom / NOWPayments is stubbed in test/payments.test.js.
      PRICE_QUARTERLY_KES: '1500',
      PRICE_YEARLY_KES: '5000',
      PRICE_QUARTERLY_USD: '12',
      PRICE_YEARLY_USD: '40',
      MPESA_ENV: 'sandbox',
      MPESA_CONSUMER_KEY: 'test-key',
      MPESA_CONSUMER_SECRET: 'test-secret',
      MPESA_SHORTCODE: '174379',
      MPESA_PASSKEY: 'test-passkey',
      MPESA_CALLBACK_TOKEN: 'test-callback-token',
      NOWPAYMENTS_API_KEY: 'test-np-key',
      NOWPAYMENTS_IPN_SECRET: 'test-ipn-secret',
      CRYPTO_CURRENCIES: 'usdttrc20,btc',
      APP_URL: 'http://localhost:5173',
      // Tests WIPE this database. Point TEST_DATABASE_URL at a throwaway database only.
      DATABASE_URL: process.env.TEST_DATABASE_URL || 'postgres://scanner:scanner@localhost:5432/ai_scanner_test',
    },
  },
});

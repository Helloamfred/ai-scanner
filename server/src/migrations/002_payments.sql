-- Which payment method the current subscription period came from: stripe | mpesa | crypto | mock.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS provider VARCHAR(50);
UPDATE subscriptions SET provider = 'stripe' WHERE stripe_subscription_id IS NOT NULL;
UPDATE subscriptions SET plan = 'quarterly' WHERE plan = 'monthly';

-- One-off payments (M-Pesa, crypto, test). Each paid row adds 90 or 365 days of access.
CREATE TABLE IF NOT EXISTS payments (
  id              CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id         CHAR(36) NOT NULL,
  provider        VARCHAR(32) NOT NULL CHECK (provider IN ('mpesa', 'crypto', 'mock')),
  plan            VARCHAR(32) NOT NULL CHECK (plan IN ('quarterly', 'yearly')),
  amount          DECIMAL(14, 2) NOT NULL,
  currency        VARCHAR(16) NOT NULL,
  status          VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
  provider_ref    VARCHAR(255),
  provider_status VARCHAR(255),
  receipt         VARCHAR(255),
  phone           VARCHAR(50),
  pay_address     VARCHAR(255),
  pay_amount      DECIMAL(36, 18),
  pay_currency    VARCHAR(32),
  actually_paid   DECIMAL(36, 18),
  expires_at      TIMESTAMP NULL,
  paid_at         TIMESTAMP NULL,
  last_checked_at TIMESTAMP NULL,
  raw             LONGTEXT,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY payments_provider_ref (provider, provider_ref),
  INDEX payments_user (user_id, created_at DESC),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS auth_events, devices, subscriptions, email_codes, sessions, oauth_accounts, users;
SET FOREIGN_KEY_CHECKS = 1;



-- Users. Email is unique regardless of case.
CREATE TABLE users (
  id                CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  email             VARCHAR(255) NOT NULL UNIQUE,
  password_hash     TEXT,
  email_verified_at TIMESTAMP NULL,
  created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Linked social logins.
CREATE TABLE oauth_accounts (
  id               CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id          CHAR(36) NOT NULL,
  provider         VARCHAR(32) NOT NULL CHECK (provider IN ('google', 'facebook', 'apple')),
  provider_user_id VARCHAR(255) NOT NULL,
  created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (provider, provider_user_id),
  INDEX oauth_accounts_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Every login creates a session row.
CREATE TABLE sessions (
  id           CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id      CHAR(36) NOT NULL,
  token_hash   VARCHAR(255) NOT NULL UNIQUE,
  user_agent   TEXT,
  ip           VARCHAR(45),
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   TIMESTAMP NOT NULL,
  revoked_at   TIMESTAMP NULL,
  INDEX sessions_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 6-digit email verification codes and password-reset tokens (hashed).
CREATE TABLE email_codes (
  id         CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id    CHAR(36) NOT NULL,
  purpose    VARCHAR(32) NOT NULL CHECK (purpose IN ('verify', 'reset')),
  code_hash  VARCHAR(255) NOT NULL,
  attempts   INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMP NOT NULL,
  used_at    TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX email_codes_lookup (user_id, purpose, created_at DESC),
  INDEX email_codes_hash (code_hash),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- One subscription per user.
CREATE TABLE subscriptions (
  user_id                CHAR(36) PRIMARY KEY,
  stripe_customer_id     VARCHAR(255) UNIQUE,
  stripe_subscription_id VARCHAR(255) UNIQUE,
  plan                   VARCHAR(100),
  status                 VARCHAR(50) NOT NULL DEFAULT 'none',
  current_period_end     TIMESTAMP NULL,
  updated_at             TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- The device a subscription is locked to.
CREATE TABLE devices (
  id           CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id      CHAR(36) NOT NULL,
  token_hash   VARCHAR(255) NOT NULL,
  label        VARCHAR(255),
  activated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at   TIMESTAMP NULL,
  INDEX devices_user_active (user_id, revoked_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Audit trail of sign-ins and account events.
CREATE TABLE auth_events (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    CHAR(36) NULL,
  email      VARCHAR(255),
  type       VARCHAR(100) NOT NULL,
  ip         VARCHAR(45),
  user_agent TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX auth_events_user (user_id, created_at DESC),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

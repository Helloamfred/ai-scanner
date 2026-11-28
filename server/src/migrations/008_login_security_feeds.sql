-- Safer sign-in: email confirmation for Google/Facebook/Apple on a new browser, and two-factor
-- authentication with an authenticator app or SMS codes. Plus the admin-managed market and news feeds.

-- A session can be "half signed in": waiting for the email confirmation or the second factor.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pending VARCHAR(32) CHECK (pending IN ('email', '2fa'));

-- One-time codes sent for sign-in (email link + code, SMS) and for confirming a phone number.
CREATE TABLE IF NOT EXISTS challenges (
  id          CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id     CHAR(36) NOT NULL,
  session_id  CHAR(36) NULL,
  kind        VARCHAR(32) NOT NULL CHECK (kind IN ('login_email', 'login_sms', 'phone_verify')),
  code_hash   VARCHAR(255) NOT NULL,
  link_hash   VARCHAR(255) UNIQUE,
  target      VARCHAR(255),
  meta        LONGTEXT NOT NULL DEFAULT '{}',
  attempts    INT NOT NULL DEFAULT 0,
  expires_at  TIMESTAMP NOT NULL,
  used_at     TIMESTAMP NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX challenges_session (session_id, kind, created_at DESC),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

-- Two-factor authentication
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS totp_secret_enc   TEXT,
  ADD COLUMN IF NOT EXISTS totp_pending_enc  TEXT,
  ADD COLUMN IF NOT EXISTS totp_enabled_at   TIMESTAMP NULL,
  ADD COLUMN IF NOT EXISTS totp_last_step    BIGINT,
  ADD COLUMN IF NOT EXISTS phone             VARCHAR(50),
  ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMP NULL,
  ADD COLUMN IF NOT EXISTS sms_2fa_at        TIMESTAMP NULL,
  ADD COLUMN IF NOT EXISTS backup_codes      LONGTEXT NOT NULL DEFAULT '[]';

-- "Remember this browser for 30 days": skips the email confirmation and the second factor here.
CREATE TABLE IF NOT EXISTS trusted_browsers (
  user_id     CHAR(36) NOT NULL,
  device_hash VARCHAR(255) NOT NULL,
  expires_at  TIMESTAMP NOT NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, device_hash),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Market data, charts and news sources the admins configure. API keys are encrypted and never sent to browsers.
CREATE TABLE IF NOT EXISTS integrations (
  `key`       VARCHAR(100) PRIMARY KEY,
  config      LONGTEXT NOT NULL DEFAULT '{}',
  secret_enc  TEXT,
  secret_hint VARCHAR(32),
  status      TEXT,
  updated_by  CHAR(36) NULL,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
);

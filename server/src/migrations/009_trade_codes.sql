-- High-reward signals (reward ratio at or above PREMIUM_MIN_RR, default 2) are "code-locked":
-- subscribers don't see their levels while they're open. Each subscriber gets a personal trade code
-- instead, which only works in their own dashboard, on their activated device, once.
ALTER TABLE signals ADD COLUMN IF NOT EXISTS reward_ratio DECIMAL(8, 2);
ALTER TABLE signals ADD COLUMN IF NOT EXISTS premium BOOLEAN NOT NULL DEFAULT false;
UPDATE signals SET reward_ratio = ROUND(ABS(take_profit - entry_price) / NULLIF(ABS(entry_price - stop_loss), 0), 2)
 WHERE take_profit IS NOT NULL AND entry_price IS NOT NULL AND stop_loss IS NOT NULL;

CREATE TABLE IF NOT EXISTS trade_codes (
  id          CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id     CHAR(36) NOT NULL,
  signal_id   CHAR(36) NOT NULL,
  device_id   CHAR(36) NULL,
  code_hash   VARCHAR(255) NOT NULL UNIQUE,
  code_enc    TEXT NOT NULL,
  sent_via    LONGTEXT NOT NULL DEFAULT '[]',
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  redeemed_at TIMESTAMP NULL,
  request_id  CHAR(36) NULL,
  UNIQUE (user_id, signal_id),
  INDEX trade_codes_signal (signal_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (signal_id) REFERENCES signals(id) ON DELETE CASCADE,
  FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL,
  FOREIGN KEY (request_id) REFERENCES trade_requests(id) ON DELETE SET NULL
);

-- Someone pasted another subscriber's code: kept for the admin's Subscribers screen.
CREATE TABLE IF NOT EXISTS trade_code_misuse (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code_id    CHAR(36) NULL,
  owner_id   CHAR(36) NULL,
  tried_by   CHAR(36) NULL,
  reason     VARCHAR(100) NOT NULL,
  ip         VARCHAR(45),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX trade_code_misuse_owner (owner_id, created_at DESC),
  FOREIGN KEY (code_id) REFERENCES trade_codes(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (tried_by) REFERENCES users(id) ON DELETE CASCADE
);

-- Where each subscriber receives signals: their Telegram and/or Discord account.
CREATE TABLE IF NOT EXISTS delivery_links (
  id           CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id      CHAR(36) NOT NULL,
  channel      VARCHAR(32) NOT NULL CHECK (channel IN ('telegram', 'discord')),
  external_id  VARCHAR(255) NOT NULL,
  username     VARCHAR(255),
  invite_link  TEXT,
  joined       BOOLEAN NOT NULL DEFAULT false,
  linked_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  joined_at    TIMESTAMP NULL,
  removed_at   TIMESTAMP NULL,
  UNIQUE (user_id, channel),
  UNIQUE (channel, external_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- One-time codes for linking a Telegram account: the website sends the user to t.me/<bot>?start=<code>.
CREATE TABLE IF NOT EXISTS telegram_link_codes (
  code_hash  VARCHAR(255) PRIMARY KEY,
  user_id    CHAR(36) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  used_at    TIMESTAMP NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

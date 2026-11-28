-- Subscribers' linked trading accounts for automatic execution of signals.
CREATE TABLE IF NOT EXISTS trading_accounts (
  id                 CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id            CHAR(36) NOT NULL,
  kind               VARCHAR(32) NOT NULL CHECK (kind IN ('metaapi', 'oanda', 'paper')),
  platform           VARCHAR(32),
  label              VARCHAR(255) NOT NULL,
  server             VARCHAR(255),
  login              VARCHAR(255),
  broker_account_id  VARCHAR(255),
  region             VARCHAR(100),
  environment        VARCHAR(32),
  credentials_enc    TEXT,
  status             VARCHAR(32) NOT NULL DEFAULT 'pending_setup'
                     CHECK (status IN ('pending_setup', 'connecting', 'connected', 'error')),
  status_detail      TEXT,
  -- Execution rules (all chosen by the subscriber)
  enabled            BOOLEAN NOT NULL DEFAULT false,
  mode               VARCHAR(32) NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'auto')),
  lot_size           DECIMAL(10, 2) NOT NULL DEFAULT 0.01 CHECK (lot_size > 0),
  max_lot            DECIMAL(10, 2) NOT NULL DEFAULT 1 CHECK (max_lot > 0),
  max_open_trades    INT NOT NULL DEFAULT 3 CHECK (max_open_trades BETWEEN 1 AND 50),
  allowed_pairs      LONGTEXT NOT NULL DEFAULT '[]',
  symbol_suffix      VARCHAR(50) NOT NULL DEFAULT '',
  require_stop_loss  BOOLEAN NOT NULL DEFAULT true,
  risk_accepted_at   TIMESTAMP NULL,
  created_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX trading_accounts_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- One row per (signal, account): the approval and what happened at the broker.
CREATE TABLE IF NOT EXISTS trade_requests (
  id              CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id         CHAR(36) NOT NULL,
  account_id      CHAR(36) NOT NULL,
  signal_id       CHAR(36) NOT NULL,
  status          VARCHAR(32) NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'executing', 'executed', 'failed', 'skipped', 'expired', 'rejected')),
  volume          DECIMAL(10, 2) NOT NULL,
  symbol          VARCHAR(50) NOT NULL,
  decided_via     VARCHAR(32),
  broker_order_id VARCHAR(255),
  fill_price      DECIMAL(20, 8),
  error           TEXT,
  notify_refs     LONGTEXT NOT NULL DEFAULT '{}',
  expires_at      TIMESTAMP NOT NULL,
  decided_at      TIMESTAMP NULL,
  executed_at     TIMESTAMP NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (account_id, signal_id),
  INDEX trade_requests_user (user_id, created_at DESC),
  INDEX trade_requests_pending (status, expires_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES trading_accounts(id) ON DELETE CASCADE,
  FOREIGN KEY (signal_id) REFERENCES signals(id) ON DELETE CASCADE
);

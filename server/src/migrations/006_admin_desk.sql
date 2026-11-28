-- Admins and the Trade Desk scanner that now produces the signals.

-- Who may open the admin console. Set through ADMIN_EMAILS or `npm run admin:grant -- you@example.com`.
ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(32) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'));

-- The desk's saved state (strategy, stops and targets, markets, watchlist, the scanner's signal book).
CREATE TABLE IF NOT EXISTS desk_state (
  scope       VARCHAR(100) NOT NULL,
  `key`       VARCHAR(100) NOT NULL,
  value       LONGTEXT,
  sealed      TEXT,
  updated_by  CHAR(36) NULL,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (scope, `key`),
  FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
);

-- Signals from the desk carry the full Trade Desk levels.
ALTER TABLE signals
  ADD COLUMN IF NOT EXISTS symbol         VARCHAR(50),
  ADD COLUMN IF NOT EXISTS take_profit_2  DECIMAL(20, 8),
  ADD COLUMN IF NOT EXISTS take_profit_3  DECIMAL(20, 8),
  ADD COLUMN IF NOT EXISTS setup          TEXT,
  ADD COLUMN IF NOT EXISTS source         VARCHAR(32) NOT NULL DEFAULT 'api' CHECK (source IN ('api', 'desk')),
  ADD COLUMN IF NOT EXISTS tp_hit         INT NOT NULL DEFAULT 0 CHECK (tp_hit BETWEEN 0 AND 3),
  ADD COLUMN IF NOT EXISTS result_r       DECIMAL(8, 2),
  ADD COLUMN IF NOT EXISTS close_reason   TEXT,
  ADD COLUMN IF NOT EXISTS broadcast      LONGTEXT NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS published_by   CHAR(36) NULL,
  ADD COLUMN IF NOT EXISTS updated_at     TIMESTAMP NULL ON UPDATE CURRENT_TIMESTAMP;

-- Add foreign key for published_by and index for open desk signals.
ALTER TABLE signals
  ADD INDEX IF NOT EXISTS signals_open_pair_source (pair, status, source),
  ADD CONSTRAINT fk_signals_published_by FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL;

-- Update status CHECK constraint to allow 'breakeven' (drop existing constraint if present, or modify column).
ALTER TABLE signals
  MODIFY COLUMN status VARCHAR(32) NOT NULL DEFAULT 'open';
ALTER TABLE signals
  ADD CONSTRAINT signals_status_check
  CHECK (status IN ('open', 'win', 'loss', 'breakeven', 'expired', 'cancelled'));

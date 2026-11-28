-- Every signal the scanner issues, and how it ended. The public track record is computed from this table,
-- so the accuracy shown on the website is always the real, current number.
CREATE TABLE IF NOT EXISTS signals (
  id           CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  external_id  VARCHAR(255) UNIQUE,
  pair         VARCHAR(50) NOT NULL,
  direction    VARCHAR(16) NOT NULL CHECK (direction IN ('buy', 'sell')),
  confidence   DECIMAL(5, 4) CHECK (confidence >= 0 AND confidence <= 1),
  timeframe    VARCHAR(20),
  entry_price  DECIMAL(20, 8),
  take_profit  DECIMAL(20, 8),
  stop_loss    DECIMAL(20, 8),
  status       VARCHAR(32) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'win', 'loss', 'expired', 'cancelled')),
  close_price  DECIMAL(20, 8),
  result_pips  DECIMAL(12, 2),
  issued_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at  TIMESTAMP NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX signals_status (status, issued_at DESC),
  INDEX signals_pair (pair, issued_at DESC)
);

-- Reviews can only be written by people who have paid. One review per account.
CREATE TABLE IF NOT EXISTS reviews (
  id           CHAR(36) PRIMARY KEY DEFAULT (UUID()),
  user_id      CHAR(36) NOT NULL UNIQUE,
  rating       INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title        VARCHAR(255) NOT NULL,
  body         TEXT NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  country      VARCHAR(100),
  status       VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'hidden')),
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX reviews_status (status, created_at DESC),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

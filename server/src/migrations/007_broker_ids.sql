-- Brokers by account ID: Deriv (account ID + API token), MT4/MT5 (login number + server), plus per-account
-- choice of which target the order's take profit uses.
ALTER TABLE trading_accounts MODIFY COLUMN kind VARCHAR(32) NOT NULL;
ALTER TABLE trading_accounts ADD CONSTRAINT trading_accounts_kind_check CHECK (kind IN ('metaapi', 'oanda', 'deriv', 'paper'));

ALTER TABLE trading_accounts
  ADD COLUMN IF NOT EXISTS broker_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS currency    VARCHAR(32),
  ADD COLUMN IF NOT EXISTS tp_level    INT NOT NULL DEFAULT 1 CHECK (tp_level BETWEEN 1 AND 3),
  ADD COLUMN IF NOT EXISTS stake       DECIMAL(12, 2) NOT NULL DEFAULT 5 CHECK (stake > 0),
  ADD COLUMN IF NOT EXISTS multiplier  INT NOT NULL DEFAULT 100 CHECK (multiplier BETWEEN 1 AND 5000);

-- What the request will place, so the subscriber sees it before pressing "Place trade".
ALTER TABLE trade_requests
  ADD COLUMN IF NOT EXISTS take_profit DECIMAL(20, 8),
  ADD COLUMN IF NOT EXISTS stake       DECIMAL(12, 2);

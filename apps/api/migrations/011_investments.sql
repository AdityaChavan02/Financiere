-- 011_investments: securities, prices, splits, trades and the current holdings of each account.
-- See docs/sure-audit/008-investments.md.

CREATE TABLE securities (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  ticker        text        NOT NULL CHECK (char_length(ticker) BETWEEN 1 AND 30),
  name          text        NOT NULL DEFAULT '' CHECK (char_length(name) <= 100),
  currency      char(3)     NOT NULL,
  asset_class   text        NOT NULL DEFAULT 'equity'
                CHECK (asset_class IN ('equity','fixed_income','commodity','real_estate','alternative_investment','liquidity')),
  sub_class     text        NOT NULL DEFAULT 'stock'
                CHECK (sub_class IN ('stock','etf','mutual_fund','bond','cash','precious_metal','commodity','cryptocurrency',
                                     'real_estate','private_equity','collectible','loan')),
  exchange      text        NOT NULL DEFAULT '' CHECK (char_length(exchange) <= 20),
  isin          text        NOT NULL DEFAULT '' CHECK (isin = '' OR isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
  archived      boolean     NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX securities_identity ON securities (household_id, upper(ticker), exchange);

CREATE TABLE security_prices (
  security_id  uuid          NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  price_date   date          NOT NULL,
  price        numeric(24,8) NOT NULL CHECK (price > 0),
  source       text          NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','import')),
  PRIMARY KEY (security_id, price_date)
);

-- 2:1 means two new units for one old; a 1:1 bonus issue is 2:1
CREATE TABLE security_splits (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  security_id  uuid     NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  split_date   date     NOT NULL,
  num          integer  NOT NULL CHECK (num BETWEEN 1 AND 10000),
  den          integer  NOT NULL CHECK (den BETWEEN 1 AND 10000),
  UNIQUE (security_id, split_date),
  CHECK (num <> den)
);

CREATE TABLE trades (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid          NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  account_id    uuid          NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  security_id   uuid          NOT NULL REFERENCES securities(id) ON DELETE RESTRICT,
  trade_date    date          NOT NULL,
  qty           numeric(24,8) NOT NULL CHECK (qty <> 0),          -- positive buys, negative sells
  price         numeric(24,8) NOT NULL CHECK (price >= 0),
  fee_minor     bigint        NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  -- cash that left (negative) or arrived (positive) in the account's cash balance, fee included
  cash_minor    bigint        NOT NULL,
  settles_cash  boolean       NOT NULL DEFAULT true,               -- false: units moved in or out, no cash (a transfer in)
  activity      text          NOT NULL DEFAULT '' CHECK (char_length(activity) <= 30),
  notes         text          NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  created_by    uuid          REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX trades_account ON trades (account_id, trade_date, id);
CREATE INDEX trades_security ON trades (security_id);

-- What each account holds today, kept in step with trades, splits and prices by the application
CREATE TABLE holdings_current (
  account_id    uuid          NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  security_id   uuid          NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  qty           numeric(24,8) NOT NULL,
  cost_minor    bigint        NOT NULL,
  price         numeric(24,8),
  value_minor   bigint        NOT NULL,
  as_of         date          NOT NULL,
  PRIMARY KEY (account_id, security_id)
);

-- the kind of cash movement a transaction was, on an investment account
ALTER TABLE transactions ADD COLUMN activity_label text NOT NULL DEFAULT ''
  CHECK (activity_label IN ('','Dividend','Interest','Fee','Contribution','Withdrawal','Transfer','Other'));

-- An investment account is worth its cash plus what it holds
CREATE OR REPLACE VIEW account_balances AS
SELECT a.id AS account_id,
       a.household_id,
       CASE
         WHEN a.kind IN ('property','vehicle','other_asset','other_liability','other')
           THEN COALESCE(v.amount_minor, a.opening_balance_minor)
         ELSE a.opening_balance_minor + COALESCE(t.total_minor, 0) + COALESCE(tc.cash, 0) + COALESCE(h.value, 0)
       END AS balance_minor
  FROM accounts a
  LEFT JOIN account_totals t ON t.account_id = a.id
  LEFT JOIN LATERAL (
    SELECT amount_minor FROM account_valuations x
     WHERE x.account_id = a.id ORDER BY x.valued_on DESC LIMIT 1
  ) v ON true
  LEFT JOIN LATERAL (
    SELECT sum(cash_minor)::bigint AS cash FROM trades x WHERE x.account_id = a.id AND x.settles_cash
  ) tc ON true
  LEFT JOIN LATERAL (
    SELECT sum(value_minor)::bigint AS value FROM holdings_current x WHERE x.account_id = a.id
  ) h ON true;

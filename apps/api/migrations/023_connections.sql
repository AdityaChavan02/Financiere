-- 023_connections: links that make separate records agree, and the realities of bank statements.
--   * a policy's premium becomes a bill, so paying it closes the bill and moves the policy's next due date
--   * a property can name its loan, and keeps a history of what it was thought to be worth
--   * a purchase can be pending until the statement shows it
--   * a refund or reversal can be matched to the purchase it undoes, and counted against that purchase's month
--   * rows that a second import (a PDF after a CSV, say) may have brought in twice wait for a person's yes or no

-- ------------------------------------------------------------------ policy premium <-> bill
ALTER TABLE recurring_series
  ADD COLUMN policy_id uuid REFERENCES policies(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX recurring_series_policy ON recurring_series (policy_id)
  WHERE policy_id IS NOT NULL AND status IN ('active','paused','suggested');

-- ------------------------------------------------------------------ property <-> loan, and its value over time
ALTER TABLE properties
  ADD COLUMN loan_account_id uuid REFERENCES accounts(id) ON DELETE SET NULL;
CREATE INDEX properties_loan ON properties (loan_account_id) WHERE loan_account_id IS NOT NULL;

CREATE TABLE property_values (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  property_id  uuid        NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  valued_on    date        NOT NULL,
  value_minor  bigint      NOT NULL CHECK (value_minor >= 0),
  source       text        NOT NULL DEFAULT 'estimate' CHECK (source IN ('estimate','purchase','valuation','sale')),
  note         text        NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, valued_on)
);
CREATE INDEX property_values_property ON property_values (property_id, valued_on DESC);

-- what is already recorded counts as the first points of the history
INSERT INTO property_values (household_id, property_id, valued_on, value_minor, source)
SELECT household_id, id, purchased_on, purchase_minor, 'purchase'
  FROM properties WHERE purchased_on IS NOT NULL AND purchase_minor IS NOT NULL
ON CONFLICT DO NOTHING;
INSERT INTO property_values (household_id, property_id, valued_on, value_minor, source)
SELECT household_id, id, COALESCE(value_on, created_at::date), value_minor, 'estimate'
  FROM properties WHERE value_minor IS NOT NULL
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------ pending or posted
ALTER TABLE transactions
  ADD COLUMN state text NOT NULL DEFAULT 'posted' CHECK (state IN ('pending','posted'));
CREATE INDEX transactions_pending ON transactions (household_id, account_id, posted_on) WHERE state = 'pending';

-- ------------------------------------------------------------------ refunds and reversals
CREATE TABLE refund_links (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  refund_tx_id   uuid        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  original_tx_id uuid        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  -- the part of the refund that offsets this purchase
  amount_minor   bigint      NOT NULL CHECK (amount_minor > 0),
  -- suggested = found by the app, waiting for a yes
  state          text        NOT NULL DEFAULT 'suggested' CHECK (state IN ('suggested','confirmed','rejected')),
  reason         text        NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200),
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  CHECK (refund_tx_id <> original_tx_id),
  UNIQUE (refund_tx_id, original_tx_id)
);
CREATE INDEX refund_links_original ON refund_links (original_tx_id) WHERE state = 'confirmed';
CREATE INDEX refund_links_refund ON refund_links (refund_tx_id) WHERE state = 'confirmed';
CREATE INDEX refund_links_open ON refund_links (household_id) WHERE state = 'suggested';

-- ------------------------------------------------------------------ the same rows brought in twice
CREATE TABLE import_duplicates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  batch_id       uuid        REFERENCES import_batches(id) ON DELETE CASCADE,
  new_tx_id      uuid        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  existing_tx_id uuid        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  reason         text        NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200),
  -- same amount, close date and the same payee: very likely one event
  strong         boolean     NOT NULL DEFAULT false,
  state          text        NOT NULL DEFAULT 'open' CHECK (state IN ('open','kept','removed')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  CHECK (new_tx_id <> existing_tx_id),
  UNIQUE (new_tx_id, existing_tx_id)
);
CREATE INDEX import_duplicates_open ON import_duplicates (household_id, batch_id) WHERE state = 'open';

-- ------------------------------------------------------------------ analytics: a refund counts against the purchase it undoes
-- With the household setting refundAttribution = 'original' (the default), a confirmed refund reduces the
-- purchase it undoes, in that purchase's month and category, and is no longer counted as income. With
-- 'received' nothing changes: the refund stays money received on the day it arrived.
DROP VIEW analytics_lines;
CREATE VIEW analytics_lines AS
  SELECT x.transaction_id, x.household_id, x.account_id, x.posted_on, x.amount_minor, x.category_id, x.merchant_id
    FROM (
      SELECT t.id AS transaction_id, t.household_id, t.account_id, t.posted_on,
             CASE
               WHEN COALESCE(hs.settings->>'refundAttribution', 'original') <> 'original' THEN t.amount_minor
               WHEN t.amount_minor < 0 THEN LEAST(0, t.amount_minor + COALESCE(offs.minor, 0))
               WHEN t.amount_minor > 0 THEN GREATEST(0, t.amount_minor - COALESCE(used.minor, 0))
               ELSE 0
             END AS amount_minor,
             t.category_id, t.merchant_id
        FROM transactions t
        LEFT JOIN household_settings hs ON hs.household_id = t.household_id
        LEFT JOIN (SELECT original_tx_id AS tx, sum(amount_minor) AS minor FROM refund_links
                    WHERE state = 'confirmed' GROUP BY original_tx_id) offs ON offs.tx = t.id
        LEFT JOIN (SELECT refund_tx_id AS tx, sum(amount_minor) AS minor FROM refund_links
                    WHERE state = 'confirmed' GROUP BY refund_tx_id) used ON used.tx = t.id
       WHERE t.in_analytics AND NOT t.is_split
    ) x
   WHERE x.amount_minor <> 0
  UNION ALL
  SELECT s.transaction_id, t.household_id, t.account_id, t.posted_on, s.amount_minor,
         s.category_id, t.merchant_id
    FROM transaction_splits s
    JOIN transactions t ON t.id = s.transaction_id
   WHERE t.in_analytics AND t.is_split;

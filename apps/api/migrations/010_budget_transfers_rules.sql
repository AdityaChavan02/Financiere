-- 010_budget_transfers_rules: budget rollover and income, first-class transfers with auto-match,
-- and a richer rules engine with run history. See docs/sure-audit/005-budgets.md, 006-transfers.md, 007-rules.md.

-- ------------------------------------------------------------------ budgets
-- Carry-over is switched on per category from a month onward; the carried amount is always derived.
CREATE TABLE budget_rollover (
  household_id uuid     NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  category_id  uuid     NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  from_month   char(7)  NOT NULL CHECK (from_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  PRIMARY KEY (household_id, category_id)
);

-- what the household expects to earn in a month, to see how much of it is planned
CREATE TABLE budget_months (
  household_id          uuid    NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  month                 char(7) NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  expected_income_minor bigint  NOT NULL CHECK (expected_income_minor >= 0),
  PRIMARY KEY (household_id, month)
);

-- ------------------------------------------------------------------ transfers
CREATE TABLE transfers (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id            uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  inflow_transaction_id   uuid        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  outflow_transaction_id  uuid        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  -- an automatic match waits for a person to confirm it; both legs are already kept out of spending
  status                  text        NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed')),
  source                  text        NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','auto')),
  created_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (inflow_transaction_id),
  UNIQUE (outflow_transaction_id),
  CHECK (inflow_transaction_id <> outflow_transaction_id)
);
CREATE INDEX transfers_household ON transfers (household_id, status);

CREATE TABLE rejected_transfers (
  household_id            uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  inflow_transaction_id   uuid NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  outflow_transaction_id  uuid NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  PRIMARY KEY (inflow_transaction_id, outflow_transaction_id)
);

-- transfers made before this table existed keep their link (the two legs share transfer_group)
INSERT INTO transfers (id, household_id, inflow_transaction_id, outflow_transaction_id, status, source)
SELECT transfer_group, min(household_id::text)::uuid,
       (array_agg(id) FILTER (WHERE amount_minor > 0))[1],
       (array_agg(id) FILTER (WHERE amount_minor <= 0))[1],
       'confirmed', 'manual'
  FROM transactions
 WHERE is_transfer AND transfer_group IS NOT NULL
 GROUP BY transfer_group
HAVING count(*) = 2
   AND count(*) FILTER (WHERE amount_minor > 0) = 1
   AND count(*) FILTER (WHERE amount_minor <= 0) = 1;

-- Paying a loan or moving money into investments leaves everyday spending: Sure counts the outgoing leg
-- of those as spending in budgets, so a home-loan EMI shows up in the month it is paid. Plain transfers
-- between own accounts and card payments (the card's own purchases already count) stay out.
DROP VIEW analytics_lines;
ALTER TABLE transactions DROP COLUMN in_analytics;
ALTER TABLE transactions
  ADD COLUMN in_analytics boolean GENERATED ALWAYS AS (
    (NOT is_transfer OR kind IN ('loan_payment','investment_contribution'))
    AND NOT excluded AND kind <> 'one_time'
  ) STORED;
CREATE VIEW analytics_lines AS
  SELECT t.id AS transaction_id, t.household_id, t.account_id, t.posted_on, t.amount_minor,
         t.category_id, t.merchant_id
    FROM transactions t
   WHERE t.in_analytics AND NOT t.is_split
  UNION ALL
  SELECT s.transaction_id, t.household_id, t.account_id, t.posted_on, s.amount_minor,
         s.category_id, t.merchant_id
    FROM transaction_splits s
    JOIN transactions t ON t.id = s.transaction_id
   WHERE t.in_analytics AND t.is_split;

-- ------------------------------------------------------------------ attribute locks
-- Which fields a person set by hand ('category','tags','merchant','payee','excluded','kind').
-- Rules and imports leave those alone.
ALTER TABLE transactions ADD COLUMN locked_attrs text[] NOT NULL DEFAULT '{}';
UPDATE transactions SET locked_attrs = array_append(locked_attrs, 'category') WHERE categorized_by = 'user';

-- ------------------------------------------------------------------ rules v2
ALTER TABLE rules
  ADD COLUMN name            text    NOT NULL DEFAULT '' CHECK (char_length(name) <= 100),
  ADD COLUMN conditions      jsonb,
  ADD COLUMN actions         jsonb,
  ADD COLUMN stop_processing boolean NOT NULL DEFAULT false,
  ADD COLUMN effective_date  date;

-- old single-condition rules become one-item groups with one action
UPDATE rules SET
  conditions = jsonb_build_object('match', 'all', 'items', jsonb_build_array(
      jsonb_build_object('field', field, 'op', op, 'value',
        CASE WHEN field = 'amount' THEN value ELSE value END))),
  actions = jsonb_build_array(jsonb_build_object('type', 'set_category', 'categoryId', category_id::text));
-- the old amount rules compared with gt/lt/equals on minor units: same meaning in the new engine

ALTER TABLE rules
  ALTER COLUMN conditions SET NOT NULL,
  ALTER COLUMN actions SET NOT NULL,
  ALTER COLUMN field DROP NOT NULL,
  ALTER COLUMN op DROP NOT NULL,
  ALTER COLUMN value DROP NOT NULL,
  ALTER COLUMN category_id DROP NOT NULL;

CREATE TABLE rule_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  rule_id       uuid        REFERENCES rules(id) ON DELETE SET NULL,
  rule_name     text        NOT NULL DEFAULT '',
  execution     text        NOT NULL CHECK (execution IN ('manual','auto','import','bulk')),
  status        text        NOT NULL CHECK (status IN ('success','failed')),
  matched       integer     NOT NULL DEFAULT 0,
  modified      integer     NOT NULL DEFAULT 0,
  error         text        NOT NULL DEFAULT '',
  executed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rule_runs_household ON rule_runs (household_id, executed_at DESC);
CREATE INDEX rule_runs_rule ON rule_runs (rule_id, executed_at DESC);

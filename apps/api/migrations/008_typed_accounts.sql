-- 008_typed_accounts: more kinds of account, valuations for things without a register, exchange rates.
-- Derived from the Sure audit in docs/sure-audit/002-accounts-valuations-fx.md.

-- ------------------------------------------------------------------ account kinds and kind-specific facts
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'accounts'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE accounts DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE accounts
  ADD CONSTRAINT accounts_kind_check CHECK (kind IN
    ('bank','cash','credit_card','loan','investment','crypto','property','vehicle','other_asset','other_liability','other')),
  ADD COLUMN subtype              text    NOT NULL DEFAULT '' CHECK (char_length(subtype) <= 40),
  -- loan terms, card limits, property area, vehicle make... validated per kind by the API
  ADD COLUMN details              jsonb   NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN exclude_from_reports boolean NOT NULL DEFAULT false,
  ADD COLUMN notes                text    NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000);

-- ------------------------------------------------------------------ valuations
-- "On this date it was worth / the statement said": the balance of a house, a car, gold, or the figure a
-- bank statement shows. Signed like balances (a liability is stored negative).
CREATE TABLE account_valuations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  account_id    uuid        NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  valued_on     date        NOT NULL,
  amount_minor  bigint      NOT NULL CHECK (amount_minor BETWEEN -9007199254740991 AND 9007199254740991),
  note          text        NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_by    uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, valued_on)
);
CREATE INDEX account_valuations_latest ON account_valuations (account_id, valued_on DESC);

-- a reconciliation posts an adjusting transaction; it is real movement but not income or spending
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_kind_check;
ALTER TABLE transactions
  ADD CONSTRAINT transactions_kind_check CHECK (kind IN
    ('standard','one_time','cc_payment','loan_payment','investment_contribution','reconciliation'));

-- one place that knows what an account is worth right now
CREATE VIEW account_balances AS
SELECT a.id AS account_id,
       a.household_id,
       CASE
         WHEN a.kind IN ('property','vehicle','other_asset','other_liability','other')
           THEN COALESCE(v.amount_minor, a.opening_balance_minor)
         ELSE a.opening_balance_minor + COALESCE(t.total_minor, 0)
       END AS balance_minor
  FROM accounts a
  LEFT JOIN account_totals t ON t.account_id = a.id
  LEFT JOIN LATERAL (
    SELECT amount_minor FROM account_valuations x
     WHERE x.account_id = a.id ORDER BY x.valued_on DESC LIMIT 1
  ) v ON true;

-- ------------------------------------------------------------------ exchange rates
-- Per household so one household's manual rate never changes another's numbers.
CREATE TABLE exchange_rates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  from_currency  char(3)     NOT NULL CHECK (from_currency ~ '^[A-Z]{3}$'),
  to_currency    char(3)     NOT NULL CHECK (to_currency ~ '^[A-Z]{3}$' AND to_currency <> from_currency),
  rate_date      date        NOT NULL,
  rate           numeric(24,10) NOT NULL CHECK (rate > 0),
  source         text        NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','frankfurter')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (household_id, from_currency, to_currency, rate_date)
);
CREATE INDEX exchange_rates_lookup ON exchange_rates (household_id, from_currency, to_currency, rate_date DESC);

-- 007_organise: tags, merchants, notes, "leave out of reports", one-time flag, splits and attachments.
-- Derived from the Sure audit in docs/sure-audit/001-organise.md. Everything is household-scoped.

-- ------------------------------------------------------------------ tags (many per transaction)
CREATE TABLE tags (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name          text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  color         text        NOT NULL DEFAULT '#e99537' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- case-insensitive uniqueness: "Travel" and "travel" are the same tag
CREATE UNIQUE INDEX tags_household_name ON tags (household_id, lower(name));

CREATE TABLE transaction_tags (
  transaction_id uuid NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  tag_id         uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (transaction_id, tag_id)
);
CREATE INDEX transaction_tags_tag ON transaction_tags (tag_id);

-- ------------------------------------------------------------------ merchants
CREATE TABLE merchants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name          text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  color         text        NOT NULL DEFAULT '#6471eb' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  website_url   text        NOT NULL DEFAULT '' CHECK (char_length(website_url) <= 200),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX merchants_household_name ON merchants (household_id, lower(name));

-- ------------------------------------------------------------------ transaction extras
ALTER TABLE transactions
  ADD COLUMN merchant_id      uuid REFERENCES merchants(id) ON DELETE SET NULL,
  ADD COLUMN notes            text    NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  -- left out of every total, budget and report (a refund that nets to nothing, a test entry, a split parent)
  ADD COLUMN excluded         boolean NOT NULL DEFAULT false,
  -- standard counts everywhere; one_time is real money that should not skew budgets and averages
  ADD COLUMN kind             text    NOT NULL DEFAULT 'standard'
        CHECK (kind IN ('standard','one_time','cc_payment','loan_payment','investment_contribution')),
  -- set when a person edits an imported row, so a re-import never overwrites their correction
  ADD COLUMN user_modified    boolean NOT NULL DEFAULT false,
  -- the money moved once (balances stay right); its category breakdown lives in transaction_splits
  ADD COLUMN is_split         boolean NOT NULL DEFAULT false;

-- One predicate for "counts toward income, spending and budgets", so every report agrees.
ALTER TABLE transactions
  ADD COLUMN in_analytics boolean GENERATED ALWAYS AS
    (NOT is_transfer AND NOT excluded AND kind <> 'one_time') STORED;

CREATE INDEX tx_merchant ON transactions (household_id, merchant_id) WHERE merchant_id IS NOT NULL;

-- ------------------------------------------------------------------ splits
-- One payment divided across categories (a supermarket bill: groceries + household + gifts).
-- The parts must add up to the transaction exactly; the database checks that at COMMIT.
CREATE TABLE transaction_splits (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id  uuid   NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  amount_minor    bigint NOT NULL CHECK (amount_minor <> 0),
  category_id     uuid   REFERENCES categories(id) ON DELETE SET NULL,
  memo            text   NOT NULL DEFAULT '' CHECK (char_length(memo) <= 200)
);
CREATE INDEX transaction_splits_tx ON transaction_splits (transaction_id);

CREATE OR REPLACE FUNCTION check_split_total() RETURNS trigger AS $$
DECLARE
  tx_id uuid := COALESCE(NEW.transaction_id, OLD.transaction_id);
  parts bigint;
  whole bigint;
  flagged boolean;
BEGIN
  SELECT amount_minor, is_split INTO whole, flagged FROM transactions WHERE id = tx_id;
  IF NOT FOUND THEN RETURN NULL; END IF;       -- the transaction itself is being deleted
  SELECT COALESCE(sum(amount_minor), 0) INTO parts FROM transaction_splits WHERE transaction_id = tx_id;
  IF flagged AND parts <> whole THEN
    RAISE EXCEPTION 'split parts (%) must add up to the transaction (%)', parts, whole USING ERRCODE = '23514';
  END IF;
  IF NOT flagged AND parts <> 0 THEN
    RAISE EXCEPTION 'a transaction with split parts must be marked as split' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER transaction_splits_total
  AFTER INSERT OR UPDATE OR DELETE ON transaction_splits
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_split_total();

-- Editing the transaction's own amount must not orphan its parts either.
CREATE OR REPLACE FUNCTION check_split_total_tx() RETURNS trigger AS $$
DECLARE parts bigint;
BEGIN
  SELECT COALESCE(sum(amount_minor), 0) INTO parts FROM transaction_splits WHERE transaction_id = NEW.id;
  IF NEW.is_split AND parts <> NEW.amount_minor THEN
    RAISE EXCEPTION 'split parts (%) must add up to the transaction (%)', parts, NEW.amount_minor USING ERRCODE = '23514';
  END IF;
  IF NOT NEW.is_split AND parts <> 0 THEN
    RAISE EXCEPTION 'a transaction with split parts must be marked as split' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER transactions_split_total
  AFTER UPDATE OF amount_minor, is_split ON transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_split_total_tx();

-- The single source for reports: what counts toward income and spending, split into its category parts.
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

-- ------------------------------------------------------------------ attachments (receipts, invoices)
CREATE TABLE transaction_attachments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id    uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  transaction_id  uuid        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  filename        text        NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 200),
  content_type    text        NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/gif','image/webp','application/pdf')),
  size_bytes      integer     NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  storage_key     text        NOT NULL,
  created_by      uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transaction_attachments_tx ON transaction_attachments (transaction_id);

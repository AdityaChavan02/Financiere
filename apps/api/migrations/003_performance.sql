-- 003_performance: keep reads fast as the ledger grows into the hundreds of thousands of rows.
--
--  1. account_totals: a running balance and count per account, maintained by a trigger, so showing an
--     account (or the dashboard) never has to add up every transaction it ever had.
--  2. A covering index for the monthly cash-flow and category reports (index-only scans).
--  3. A partial index for "transactions that need a category".
--  4. Trigram indexes so substring search on payee/memo is an index lookup, not a table scan.

CREATE TABLE account_totals (
  account_id   uuid   PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  total_minor  bigint NOT NULL DEFAULT 0,
  tx_count     bigint NOT NULL DEFAULT 0
);

INSERT INTO account_totals (account_id, total_minor, tx_count)
SELECT account_id, sum(amount_minor), count(*) FROM transactions GROUP BY account_id;

CREATE OR REPLACE FUNCTION transactions_sync_totals() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO account_totals (account_id, total_minor, tx_count)
    VALUES (NEW.account_id, NEW.amount_minor, 1)
    ON CONFLICT (account_id) DO UPDATE
      SET total_minor = account_totals.total_minor + EXCLUDED.total_minor,
          tx_count    = account_totals.tx_count + 1;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE account_totals
       SET total_minor = total_minor - OLD.amount_minor, tx_count = tx_count - 1
     WHERE account_id = OLD.account_id;
  ELSE
    IF NEW.account_id = OLD.account_id THEN
      IF NEW.amount_minor <> OLD.amount_minor THEN
        UPDATE account_totals SET total_minor = total_minor + NEW.amount_minor - OLD.amount_minor
         WHERE account_id = NEW.account_id;
      END IF;
    ELSE
      UPDATE account_totals SET total_minor = total_minor - OLD.amount_minor, tx_count = tx_count - 1
       WHERE account_id = OLD.account_id;
      INSERT INTO account_totals (account_id, total_minor, tx_count) VALUES (NEW.account_id, NEW.amount_minor, 1)
      ON CONFLICT (account_id) DO UPDATE
        SET total_minor = account_totals.total_minor + EXCLUDED.total_minor, tx_count = account_totals.tx_count + 1;
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER transactions_totals
AFTER INSERT OR UPDATE OF amount_minor, account_id OR DELETE ON transactions
FOR EACH ROW EXECUTE FUNCTION transactions_sync_totals();

CREATE INDEX tx_report_cover ON transactions (household_id, posted_on)
  INCLUDE (amount_minor, category_id, is_transfer);

CREATE INDEX tx_needs_category ON transactions (household_id)
  WHERE category_id IS NULL AND NOT is_transfer;

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX tx_payee_trgm ON transactions USING gin (payee gin_trgm_ops);
CREATE INDEX tx_memo_trgm  ON transactions USING gin (memo gin_trgm_ops);

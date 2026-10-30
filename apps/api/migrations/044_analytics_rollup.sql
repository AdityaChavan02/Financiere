-- 044_analytics_rollup: the home and insights screens read a stored rollup instead of pricing every line of the history.
--
-- analytics_rollup holds the lines of analytics_lines summed per account, day, category, kind of transaction and
-- direction (credit or debit) (the kind is what the income, spent, invested and loans measures split on; the direction
-- is what income versus spent split on, so the two never net against each other). It is filled from the view itself, so its
-- numbers are the view's numbers by construction, and each reader measures the same way it always did.
--
-- analytics_dirty says which account-months have changed since the last fill. Triggers on every table the view reads
-- record the change inside the writing transaction; analytics_rollup_refresh() refills only those, and it runs under
-- the same per-household lock the writers take, so a screen never reads a half-written change. A mark for the whole
-- household (month 0001-01-01) refills everything: a currency, a setting that changes conversion or refund
-- attribution, an exchange rate, or a truncate.

CREATE TABLE analytics_rollup (
  household_id uuid   NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  account_id   uuid   NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  posted_on    date   NOT NULL,
  category_id  uuid            REFERENCES categories(id) ON DELETE SET NULL,
  kind         text   NOT NULL,
  amount_minor bigint NOT NULL
);
CREATE INDEX analytics_rollup_household_date ON analytics_rollup (household_id, posted_on);
CREATE INDEX analytics_rollup_account_date   ON analytics_rollup (household_id, account_id, posted_on);

-- account_id is not a real account for a whole-household mark: the nil uuid stands for "every account" there
CREATE TABLE analytics_dirty (
  household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  account_id   uuid NOT NULL,
  month        date NOT NULL,
  PRIMARY KEY (household_id, account_id, month)
);

-- ------------------------------------------------------------------ marks
-- Every mark takes the household's lock first, so a refresh (which takes the same lock) never interleaves with a write.
-- A household being deleted (its transactions cascade with it) is no longer there to mark: skip it, or the mark's
-- foreign key would refuse the delete.
CREATE FUNCTION analytics_mark(hh uuid, acct uuid, on_date date) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF hh IS NULL OR acct IS NULL OR on_date IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('analytics:' || hh::text, 0));
  IF NOT EXISTS (SELECT 1 FROM households WHERE id = hh) THEN RETURN; END IF;
  INSERT INTO analytics_dirty (household_id, account_id, month)
  VALUES (hh, acct, date_trunc('month', on_date)::date)
  ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION analytics_mark_household(hh uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF hh IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('analytics:' || hh::text, 0));
  IF NOT EXISTS (SELECT 1 FROM households WHERE id = hh) THEN RETURN; END IF;
  INSERT INTO analytics_dirty (household_id, account_id, month)
  VALUES (hh, '00000000-0000-0000-0000-000000000000', '0001-01-01')
  ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION analytics_mark_tx(tx uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t record;
BEGIN
  IF tx IS NULL THEN RETURN; END IF;
  -- a transaction being deleted is not found here; its own trigger marks its month
  SELECT household_id, account_id, posted_on INTO t FROM transactions WHERE id = tx;
  IF FOUND THEN PERFORM analytics_mark(t.household_id, t.account_id, t.posted_on); END IF;
END $$;

-- transactions: the columns the view and the measures read (in_analytics already covers is_transfer, excluded, kind)
CREATE FUNCTION analytics_mark_transactions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM analytics_mark(OLD.household_id, OLD.account_id, OLD.posted_on); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM analytics_mark(NEW.household_id, NEW.account_id, NEW.posted_on); END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER transactions_analytics_insert AFTER INSERT ON transactions
  FOR EACH ROW EXECUTE FUNCTION analytics_mark_transactions();
CREATE TRIGGER transactions_analytics_delete AFTER DELETE ON transactions
  FOR EACH ROW EXECUTE FUNCTION analytics_mark_transactions();
CREATE TRIGGER transactions_analytics_update AFTER UPDATE ON transactions FOR EACH ROW
  WHEN ((OLD.household_id, OLD.account_id, OLD.posted_on, OLD.amount_minor, OLD.category_id, OLD.kind, OLD.is_split, OLD.in_analytics)
        IS DISTINCT FROM
        (NEW.household_id, NEW.account_id, NEW.posted_on, NEW.amount_minor, NEW.category_id, NEW.kind, NEW.is_split, NEW.in_analytics))
  EXECUTE FUNCTION analytics_mark_transactions();

CREATE FUNCTION analytics_mark_all() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO analytics_dirty (household_id, account_id, month)
  SELECT id, '00000000-0000-0000-0000-000000000000', '0001-01-01' FROM households
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER transactions_analytics_truncate AFTER TRUNCATE ON transactions
  FOR EACH STATEMENT EXECUTE FUNCTION analytics_mark_all();

-- split parts: the transaction they belong to is marked (its old and new one, when a part moves)
CREATE FUNCTION analytics_mark_splits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM analytics_mark_tx(OLD.transaction_id); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM analytics_mark_tx(NEW.transaction_id); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER transaction_splits_analytics AFTER INSERT OR UPDATE OR DELETE ON transaction_splits
  FOR EACH ROW EXECUTE FUNCTION analytics_mark_splits();

-- refund links: both sides are marked, because the purchase and its refund may sit in different months
CREATE FUNCTION analytics_mark_refunds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM analytics_mark_tx(OLD.refund_tx_id);
    PERFORM analytics_mark_tx(OLD.original_tx_id);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM analytics_mark_tx(NEW.refund_tx_id);
    PERFORM analytics_mark_tx(NEW.original_tx_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER refund_links_analytics AFTER INSERT OR UPDATE OR DELETE ON refund_links
  FOR EACH ROW EXECUTE FUNCTION analytics_mark_refunds();

-- settings that change conversion or refund attribution: the whole household
CREATE FUNCTION analytics_mark_settings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM analytics_mark_household(COALESCE(NEW.household_id, OLD.household_id));
  RETURN NULL;
END $$;
CREATE TRIGGER household_settings_analytics_insert AFTER INSERT OR DELETE ON household_settings
  FOR EACH ROW EXECUTE FUNCTION analytics_mark_settings();
CREATE TRIGGER household_settings_analytics_update AFTER UPDATE ON household_settings FOR EACH ROW
  WHEN (OLD.settings->'refundAttribution' IS DISTINCT FROM NEW.settings->'refundAttribution'
     OR OLD.settings->'fxLookbackDays' IS DISTINCT FROM NEW.settings->'fxLookbackDays')
  EXECUTE FUNCTION analytics_mark_settings();

CREATE TRIGGER exchange_rates_analytics AFTER INSERT OR UPDATE OR DELETE ON exchange_rates
  FOR EACH ROW EXECUTE FUNCTION analytics_mark_settings();

-- currencies: an account's or the household's currency changes every conversion of its lines
CREATE FUNCTION analytics_mark_currency() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM analytics_mark_household(NEW.household_id);
  RETURN NULL;
END $$;
CREATE TRIGGER accounts_analytics_currency AFTER UPDATE OF currency ON accounts FOR EACH ROW
  WHEN (OLD.currency IS DISTINCT FROM NEW.currency)
  EXECUTE FUNCTION analytics_mark_currency();

CREATE FUNCTION analytics_mark_household_currency() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM analytics_mark_household(NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER households_analytics_currency AFTER UPDATE OF currency ON households FOR EACH ROW
  WHEN (OLD.currency IS DISTINCT FROM NEW.currency)
  EXECUTE FUNCTION analytics_mark_household_currency();

-- ------------------------------------------------------------------ fill and refresh
CREATE FUNCTION analytics_rollup_fill(hh uuid, acct uuid, from_month date) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO analytics_rollup (household_id, account_id, posted_on, category_id, kind, amount_minor)
  SELECT l.household_id, l.account_id, l.posted_on, l.category_id, t.kind, sum(l.amount_minor)::bigint
    FROM analytics_lines l
    JOIN transactions t ON t.id = l.transaction_id
   WHERE l.household_id = hh
     AND (acct IS NULL OR l.account_id = acct)
     AND (from_month IS NULL OR (l.posted_on >= from_month AND l.posted_on < (from_month + interval '1 month')::date))
   -- credits and debits stay in separate rows: income counts only credits and spent only debits, so a day's
   -- +1,000 and -3,000 must not be netted into one -2,000 line
   GROUP BY l.household_id, l.account_id, l.posted_on, l.category_id, t.kind, (l.amount_minor > 0);
END $$;

-- Brings one household's rollup up to date. Cheap when nothing is marked; a whole-household mark refills everything.
CREATE FUNCTION analytics_rollup_refresh(hh uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('analytics:' || hh::text, 0));
  IF NOT EXISTS (SELECT 1 FROM analytics_dirty WHERE household_id = hh) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM analytics_dirty WHERE household_id = hh AND month = '0001-01-01') THEN
    DELETE FROM analytics_rollup WHERE household_id = hh;
    PERFORM analytics_rollup_fill(hh, NULL, NULL);
  ELSE
    FOR d IN SELECT account_id, month FROM analytics_dirty WHERE household_id = hh LOOP
      DELETE FROM analytics_rollup
       WHERE household_id = hh AND account_id = d.account_id
         AND posted_on >= d.month AND posted_on < (d.month + interval '1 month')::date;
      PERFORM analytics_rollup_fill(hh, d.account_id, d.month);
    END LOOP;
  END IF;
  DELETE FROM analytics_dirty WHERE household_id = hh;
END $$;

-- every household starts with a whole-household mark, so the first screen that reads the rollup fills it
INSERT INTO analytics_dirty (household_id, account_id, month)
SELECT id, '00000000-0000-0000-0000-000000000000', '0001-01-01' FROM households;

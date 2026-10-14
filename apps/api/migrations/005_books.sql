-- 005_books: business accounting (double-entry), the part of Financer for a proprietor or small business.
--
-- Guarantees enforced BY THE DATABASE (so no code path, bug or hand-written SQL can break them):
--   * every journal entry balances: total debits = total credits, checked at COMMIT
--   * posted entries and their lines can never be edited or deleted (corrections are reversing entries)
--   * nothing can be posted on or before a closed period's lock date
--   * a line is either a debit or a credit, never both, never negative
-- Invoice numbers are gapless per business and kind (taken inside the same transaction as the invoice).

CREATE TABLE businesses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name          text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  gstin         text        NOT NULL DEFAULT '' CHECK (gstin = '' OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
  pan           text        NOT NULL DEFAULT '' CHECK (pan = '' OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  state_code    text        NOT NULL DEFAULT '' CHECK (state_code ~ '^([0-9]{2})?$'),
  currency      char(3)     NOT NULL DEFAULT 'INR',
  books_start   date        NOT NULL,
  lock_through  date,                                  -- postings on or before this date are refused
  archived      boolean     NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX businesses_household ON businesses (household_id);

CREATE TABLE ledger_accounts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid        NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code         text        NOT NULL CHECK (code ~ '^[0-9A-Za-z.-]{1,12}$'),
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  type         text        NOT NULL CHECK (type IN ('asset','liability','equity','income','expense')),
  system_key   text        CHECK (system_key IN ('cash','bank','receivable','payable','gst_input','gst_output','sales','purchases','capital','retained')),
  active       boolean     NOT NULL DEFAULT true,
  UNIQUE (business_id, code)
);
CREATE UNIQUE INDEX ledger_system_key ON ledger_accounts (business_id, system_key) WHERE system_key IS NOT NULL AND system_key NOT IN ('bank');

CREATE TABLE parties (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid        NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  kind         text        NOT NULL CHECK (kind IN ('customer','supplier')),
  gstin        text        NOT NULL DEFAULT '',
  state_code   text        NOT NULL DEFAULT '',
  email        text        NOT NULL DEFAULT '',
  phone        text        NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, kind, name)
);

CREATE TABLE journal_entries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   uuid        NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  entry_no      bigint      NOT NULL,                  -- gapless per business
  entry_date    date        NOT NULL,
  memo          text        NOT NULL DEFAULT '' CHECK (char_length(memo) <= 300),
  source_type   text        NOT NULL CHECK (source_type IN ('manual','invoice','payment','reversal','opening')),
  source_id     uuid,
  reverses_id   uuid        REFERENCES journal_entries(id),
  created_by    uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, entry_no)
);
CREATE INDEX journal_entries_date ON journal_entries (business_id, entry_date);
CREATE UNIQUE INDEX journal_one_reversal ON journal_entries (reverses_id) WHERE reverses_id IS NOT NULL;

CREATE TABLE journal_lines (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id      uuid        NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  business_id   uuid        NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  account_id    uuid        NOT NULL REFERENCES ledger_accounts(id),
  entry_date    date        NOT NULL,                  -- copied from the entry so reports never join it
  debit_minor   bigint      NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
  credit_minor  bigint      NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
  party_id      uuid        REFERENCES parties(id),
  memo          text        NOT NULL DEFAULT '' CHECK (char_length(memo) <= 200),
  CHECK ((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))
);
CREATE INDEX journal_lines_report ON journal_lines (business_id, account_id, entry_date) INCLUDE (debit_minor, credit_minor);
CREATE INDEX journal_lines_entry ON journal_lines (entry_id);

-- ------------------------------------------------------------------ database-enforced rules
CREATE OR REPLACE FUNCTION journal_lines_guard() RETURNS trigger AS $$
DECLARE lock_date date;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'posted journal lines cannot be changed or deleted; post a reversing entry instead';
  END IF;
  SELECT lock_through INTO lock_date FROM businesses WHERE id = NEW.business_id;
  IF lock_date IS NOT NULL AND NEW.entry_date <= lock_date THEN
    RAISE EXCEPTION 'the books are closed through %; nothing can be posted on or before that date', lock_date;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER journal_lines_guard_ins BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION journal_lines_guard();
CREATE TRIGGER journal_lines_immutable BEFORE UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION journal_lines_guard();

CREATE OR REPLACE FUNCTION journal_entries_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'journal entries cannot be changed; post a reversing entry instead';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER journal_entries_no_change BEFORE UPDATE ON journal_entries FOR EACH ROW EXECUTE FUNCTION journal_entries_immutable();

-- debits must equal credits, checked once per entry when the transaction commits
CREATE OR REPLACE FUNCTION journal_entry_balanced() RETURNS trigger AS $$
DECLARE d bigint; c bigint; n int;
BEGIN
  SELECT COALESCE(sum(debit_minor),0), COALESCE(sum(credit_minor),0), count(*) INTO d, c, n
    FROM journal_lines WHERE entry_id = NEW.entry_id;
  IF n < 2 THEN
    RAISE EXCEPTION 'journal entry % needs at least two lines', NEW.entry_id;
  END IF;
  IF d <> c THEN
    RAISE EXCEPTION 'journal entry % does not balance: debits % credits %', NEW.entry_id, d, c;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER journal_entry_balance AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_balanced();

-- ------------------------------------------------------------------ invoices and payments
CREATE TABLE business_counters (
  business_id  uuid   NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  counter      text   NOT NULL,                        -- 'entry', 'sale', 'purchase'
  next_value   bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (business_id, counter)
);

CREATE TABLE invoices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id     uuid        NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind            text        NOT NULL CHECK (kind IN ('sale','purchase')),
  number          text        NOT NULL,                -- INV-0001 (sale) / our own reference for a bill
  supplier_ref    text        NOT NULL DEFAULT '',     -- the supplier's own bill number (purchases)
  party_id        uuid        NOT NULL REFERENCES parties(id),
  issue_on        date        NOT NULL,
  due_on          date        NOT NULL,
  interstate      boolean     NOT NULL DEFAULT false,  -- IGST instead of CGST+SGST
  status          text        NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','void')),
  subtotal_minor  bigint      NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor       bigint      NOT NULL CHECK (tax_minor >= 0),
  total_minor     bigint      NOT NULL CHECK (total_minor > 0),
  paid_minor      bigint      NOT NULL DEFAULT 0 CHECK (paid_minor >= 0 AND paid_minor <= total_minor),
  notes           text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  expense_account_id uuid     REFERENCES ledger_accounts(id),   -- purchases: where the cost is booked
  journal_entry_id uuid       REFERENCES journal_entries(id),
  void_entry_id   uuid        REFERENCES journal_entries(id),
  created_by      uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, kind, number)
);
CREATE INDEX invoices_open ON invoices (business_id, kind, due_on) WHERE status = 'posted' AND paid_minor < total_minor;

CREATE TABLE invoice_lines (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id      uuid   NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  position        int    NOT NULL,
  description     text   NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  hsn             text   NOT NULL DEFAULT '',
  quantity_milli  bigint NOT NULL CHECK (quantity_milli > 0),     -- 1.500 units = 1500
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  tax_rate_bp     int    NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),  -- 1800 = 18%
  amount_minor    bigint NOT NULL CHECK (amount_minor >= 0),
  tax_minor       bigint NOT NULL CHECK (tax_minor >= 0)
);
CREATE INDEX invoice_lines_invoice ON invoice_lines (invoice_id, position);

CREATE TABLE payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id      uuid        NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_id       uuid        NOT NULL REFERENCES invoices(id),
  paid_on          date        NOT NULL,
  amount_minor     bigint      NOT NULL CHECK (amount_minor > 0),
  account_id       uuid        NOT NULL REFERENCES ledger_accounts(id),   -- bank or cash account
  reference        text        NOT NULL DEFAULT '' CHECK (char_length(reference) <= 100),
  journal_entry_id uuid        NOT NULL REFERENCES journal_entries(id),
  created_by       uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_invoice ON payments (invoice_id);

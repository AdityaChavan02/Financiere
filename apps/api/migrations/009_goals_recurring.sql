-- 009_goals_recurring: savings goals with pledges, and recurring payments (bills, subscriptions, income).
-- Derived from the Sure audit in docs/sure-audit/003-goals.md and 004-recurring-bills.md.

-- ------------------------------------------------------------------ goals
CREATE TABLE goals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name           text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  kind           text        NOT NULL DEFAULT 'one_off' CHECK (kind IN ('one_off','maintained')),
  state          text        NOT NULL DEFAULT 'active' CHECK (state IN ('active','paused','completed','archived')),
  currency       char(3)     NOT NULL,
  target_minor   bigint      NOT NULL CHECK (target_minor > 0),
  target_date    date,
  -- "fixed" amount, or N months of what the household spends (target_minor is the last computed figure)
  target_mode    text        NOT NULL DEFAULT 'fixed' CHECK (target_mode IN ('fixed','months_of_expenses')),
  target_months  integer     CHECK (target_months IS NULL OR target_months BETWEEN 1 AND 60),
  progress_basis text        NOT NULL DEFAULT 'balance' CHECK (progress_basis IN ('balance','contributions')),
  consumed_minor bigint      NOT NULL DEFAULT 0 CHECK (consumed_minor >= 0),
  -- snapshot of what was set aside when the goal was completed (so later spending does not change history)
  completed_minor bigint,
  completed_at   timestamptz,
  color          text        NOT NULL DEFAULT '#4da568' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  icon           text        NOT NULL DEFAULT 'target' CHECK (char_length(icon) <= 40),
  notes          text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'maintained' OR target_date IS NULL),
  CHECK (target_mode <> 'months_of_expenses' OR target_months IS NOT NULL)
);
CREATE INDEX goals_household ON goals (household_id, state);

CREATE TABLE goal_accounts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id        uuid   NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  account_id     uuid   NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- NULL = "whatever is in this account that other goals have not earmarked"
  allocated_minor bigint CHECK (allocated_minor IS NULL OR allocated_minor >= 0),
  UNIQUE (goal_id, account_id)
);
CREATE INDEX goal_accounts_account ON goal_accounts (account_id);

-- "I will put 5,000 towards this": matched later to the transfer that does it.
CREATE TABLE goal_pledges (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id           uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  goal_id                uuid        NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  account_id             uuid        NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind                   text        NOT NULL CHECK (kind IN ('transfer','manual_save')),
  amount_minor           bigint      NOT NULL CHECK (amount_minor > 0),
  currency               char(3)     NOT NULL,
  status                 text        NOT NULL DEFAULT 'open' CHECK (status IN ('open','matched','cancelled','expired')),
  expires_at             timestamptz NOT NULL,
  matched_transaction_id uuid        REFERENCES transactions(id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now()
);
-- one transaction can settle only one pledge
CREATE UNIQUE INDEX goal_pledges_tx ON goal_pledges (matched_transaction_id) WHERE matched_transaction_id IS NOT NULL;
-- and a person cannot stack two identical open pledges by double-clicking
CREATE UNIQUE INDEX goal_pledges_open ON goal_pledges (goal_id, account_id, kind, amount_minor) WHERE status = 'open';
CREATE INDEX goal_pledges_household ON goal_pledges (household_id, status);

-- ------------------------------------------------------------------ recurring series
CREATE TABLE recurring_series (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id    uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name            text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  kind            text        NOT NULL DEFAULT 'bill' CHECK (kind IN ('bill','subscription','income','installment')),
  -- suggested = found in history, waiting for a yes; ended = reached its end date or count
  status          text        NOT NULL DEFAULT 'active' CHECK (status IN ('suggested','active','paused','cancelled','ended')),
  account_id      uuid        REFERENCES accounts(id) ON DELETE SET NULL,
  merchant_id     uuid        REFERENCES merchants(id) ON DELETE SET NULL,
  category_id     uuid        REFERENCES categories(id) ON DELETE SET NULL,
  payee           text        NOT NULL DEFAULT '' CHECK (char_length(payee) <= 200),
  currency        char(3)     NOT NULL,
  amount_minor    bigint      NOT NULL CHECK (amount_minor > 0),
  amount_strategy text        NOT NULL DEFAULT 'fixed' CHECK (amount_strategy IN ('fixed','average','last')),
  tolerance_bp    integer     NOT NULL DEFAULT 750 CHECK (tolerance_bp BETWEEN 0 AND 10000),
  frequency       text        NOT NULL CHECK (frequency IN
                    ('weekly','biweekly','semimonthly','monthly','quarterly','semiannual','annual','interval')),
  day_of_month    integer     CHECK (day_of_month IS NULL OR day_of_month = -1 OR day_of_month BETWEEN 1 AND 31),
  second_day_of_month integer CHECK (second_day_of_month IS NULL OR second_day_of_month = -1 OR second_day_of_month BETWEEN 1 AND 31),
  weekday         integer     CHECK (weekday IS NULL OR weekday BETWEEN 0 AND 6),
  month_of_year   integer     CHECK (month_of_year IS NULL OR month_of_year BETWEEN 1 AND 12),
  every           integer     CHECK (every IS NULL OR every BETWEEN 1 AND 99),
  unit            text        CHECK (unit IS NULL OR unit IN ('weekly','monthly','yearly')),
  anchor_date     date,
  -- occurrences are generated from this day on (so adding a bill today does not invent overdue history)
  tracked_from    date        NOT NULL DEFAULT current_date,
  weekend_adjust  text        NOT NULL DEFAULT 'none' CHECK (weekend_adjust IN ('none','before','after')),
  end_mode        text        NOT NULL DEFAULT 'never' CHECK (end_mode IN ('never','on_date','after_count')),
  end_on          date,
  end_after_count integer     CHECK (end_after_count IS NULL OR end_after_count BETWEEN 1 AND 1200),
  occurrence_count integer    NOT NULL DEFAULT 0,
  days_early      integer     NOT NULL DEFAULT 2 CHECK (days_early BETWEEN 0 AND 30),
  days_late       integer     NOT NULL DEFAULT 7 CHECK (days_late BETWEEN 0 AND 60),
  notify_days     integer     NOT NULL DEFAULT 3 CHECK (notify_days BETWEEN 0 AND 30),
  grace_days      integer     NOT NULL DEFAULT 3 CHECK (grace_days BETWEEN 0 AND 30),
  autopay         boolean     NOT NULL DEFAULT false,
  payment_url     text        NOT NULL DEFAULT '' CHECK (payment_url = '' OR payment_url ~ '^https?://'),
  trial_ends_on   date,
  cancelled_on    date,
  notes           text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  manual          boolean     NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (end_mode <> 'on_date' OR end_on IS NOT NULL),
  CHECK (end_mode <> 'after_count' OR end_after_count IS NOT NULL)
);
CREATE INDEX recurring_series_household ON recurring_series (household_id, status);

CREATE TABLE recurring_occurrences (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  series_id      uuid        NOT NULL REFERENCES recurring_series(id) ON DELETE CASCADE,
  original_due_on date       NOT NULL,
  due_on         date        NOT NULL,
  -- fixed at the moment it is closed, so a later price change does not rewrite history
  expected_minor bigint      CHECK (expected_minor IS NULL OR expected_minor >= 0),
  status         text        NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','paid','skipped','missed')),
  snoozed_until  date,
  closed_at      timestamptz,
  closed_source  text        CHECK (closed_source IS NULL OR closed_source IN ('auto','user')),
  notes          text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_id, original_due_on)
);
CREATE INDEX recurring_occ_due ON recurring_occurrences (household_id, due_on) WHERE status = 'scheduled';
CREATE INDEX recurring_occ_series ON recurring_occurrences (series_id, due_on DESC);

CREATE TABLE recurring_allocations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  occurrence_id  uuid        NOT NULL REFERENCES recurring_occurrences(id) ON DELETE CASCADE,
  -- null for "I paid this outside the app" (cash, a cheque that is not in the ledger)
  transaction_id uuid        REFERENCES transactions(id) ON DELETE CASCADE,
  allocated_minor bigint     NOT NULL CHECK (allocated_minor > 0),
  state          text        NOT NULL DEFAULT 'confirmed' CHECK (state IN ('suggested','confirmed')),
  source         text        NOT NULL CHECK (source IN ('auto','user')),
  confidence     numeric(5,4),
  signals        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  paid_on        date,
  created_at     timestamptz NOT NULL DEFAULT now()
);
-- a transaction pays at most one due date
CREATE UNIQUE INDEX recurring_alloc_tx ON recurring_allocations (transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX recurring_alloc_occ ON recurring_allocations (occurrence_id);

-- "this payment is not that bill": remembered so it is never suggested again
CREATE TABLE recurring_rejections (
  series_id      uuid NOT NULL REFERENCES recurring_series(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  PRIMARY KEY (series_id, transaction_id)
);

CREATE TABLE recurring_price_changes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  series_id      uuid        NOT NULL REFERENCES recurring_series(id) ON DELETE CASCADE,
  effective_on   date        NOT NULL,
  previous_minor bigint      NOT NULL,
  new_minor      bigint      NOT NULL,
  transaction_id uuid        REFERENCES transactions(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recurring_price_series ON recurring_price_changes (series_id, effective_on DESC);

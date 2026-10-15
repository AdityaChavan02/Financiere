-- 015_ledger: the family's physical and promised things: properties, holdings (gold, bonds, deposits),
-- insurance policies, sinking funds, and money owed to or by the household.
-- None of these is bound to a bank account, so they are household-wide (account privacy does not apply).

CREATE TABLE properties (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name          text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  kind          text        NOT NULL DEFAULT 'home' CHECK (kind IN ('home','land','vehicle','commercial','other')),
  address       text        NOT NULL DEFAULT '' CHECK (char_length(address) <= 300),
  person_id     uuid        REFERENCES people(id) ON DELETE SET NULL,   -- whose name it is in
  purchased_on  date,
  purchase_minor bigint     CHECK (purchase_minor IS NULL OR purchase_minor >= 0),
  value_minor   bigint      CHECK (value_minor IS NULL OR value_minor >= 0),
  value_on      date,
  currency      char(3)     NOT NULL,
  notes         text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX properties_household ON properties (household_id);

-- who pays what for a property: tax, maintenance, rent received, loan instalment
CREATE TABLE property_costs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id     uuid   NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  label           text   NOT NULL CHECK (char_length(label) BETWEEN 1 AND 100),
  amount_minor    bigint NOT NULL CHECK (amount_minor > 0),
  frequency       text   NOT NULL DEFAULT 'monthly' CHECK (frequency IN ('monthly','quarterly','semiannual','annual','one_off')),
  payer_person_id uuid   REFERENCES people(id) ON DELETE SET NULL,
  direction       text   NOT NULL DEFAULT 'pay' CHECK (direction IN ('pay','receive'))
);
CREATE INDEX property_costs_property ON property_costs (property_id);

ALTER TABLE documents ADD COLUMN property_id uuid REFERENCES properties(id) ON DELETE SET NULL;
CREATE INDEX documents_property ON documents (property_id) WHERE property_id IS NOT NULL;

-- ------------------------------------------------------------------ holdings
-- Quantity is held in thousandths (3.250 g = 3250) so value arithmetic is exact integers.
CREATE TABLE holdings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name           text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  kind           text        NOT NULL DEFAULT 'gold' CHECK (kind IN
                   ('gold','silver','jewellery','bond','sgb','fd','rd','other')),
  quantity_milli bigint      NOT NULL DEFAULT 1000 CHECK (quantity_milli > 0),
  unit           text        NOT NULL DEFAULT 'unit' CHECK (unit IN ('g','kg','oz','unit','piece')),
  -- latest daily rate for this key is used; otherwise unit_rate_minor
  rate_key       text        NOT NULL DEFAULT '' CHECK (char_length(rate_key) <= 40),
  unit_rate_minor bigint     CHECK (unit_rate_minor IS NULL OR unit_rate_minor >= 0),
  purchase_minor bigint      CHECK (purchase_minor IS NULL OR purchase_minor >= 0),
  purchased_on   date,
  matures_on     date,
  status         text        NOT NULL DEFAULT 'held' CHECK (status IN ('held','sold','pledged','gifted')),
  status_note    text        NOT NULL DEFAULT '' CHECK (char_length(status_note) <= 200),
  status_on      date,
  sold_minor     bigint      CHECK (sold_minor IS NULL OR sold_minor >= 0),
  person_id      uuid        REFERENCES people(id) ON DELETE SET NULL,
  location       text        NOT NULL DEFAULT '' CHECK (char_length(location) <= 120),
  currency       char(3)     NOT NULL,
  notes          text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX holdings_household ON holdings (household_id, status);

CREATE TABLE holding_rates (
  household_id uuid   NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  rate_key     text   NOT NULL CHECK (char_length(rate_key) BETWEEN 1 AND 40),
  on_date      date   NOT NULL,
  rate_minor   bigint NOT NULL CHECK (rate_minor >= 0),
  PRIMARY KEY (household_id, rate_key, on_date)
);

-- ------------------------------------------------------------------ policies
CREATE TABLE policies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name           text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  insurer        text        NOT NULL DEFAULT '' CHECK (char_length(insurer) <= 100),
  policy_no      text        NOT NULL DEFAULT '' CHECK (char_length(policy_no) <= 60),
  kind           text        NOT NULL DEFAULT 'health' CHECK (kind IN ('life','term','health','vehicle','home','travel','other')),
  person_id      uuid        REFERENCES people(id) ON DELETE SET NULL,   -- insured
  cover_minor    bigint      CHECK (cover_minor IS NULL OR cover_minor >= 0),
  premium_minor  bigint      CHECK (premium_minor IS NULL OR premium_minor >= 0),
  frequency      text        NOT NULL DEFAULT 'annual' CHECK (frequency IN ('monthly','quarterly','semiannual','annual','single')),
  next_due_on    date,
  starts_on      date,
  ends_on        date,
  status         text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','lapsed','matured','cancelled','claimed')),
  nominee        text        NOT NULL DEFAULT '' CHECK (char_length(nominee) <= 100),
  currency       char(3)     NOT NULL,
  notes          text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX policies_household ON policies (household_id, status);

-- ------------------------------------------------------------------ sinking funds
CREATE TABLE sinking_funds (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  target_minor bigint      NOT NULL CHECK (target_minor > 0),
  target_on    date,
  status       text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','cancelled')),
  currency     char(3)     NOT NULL,
  notes        text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sinking_funds_household ON sinking_funds (household_id, status);

CREATE TABLE sinking_contributions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id      uuid   NOT NULL REFERENCES sinking_funds(id) ON DELETE CASCADE,
  on_date      date   NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),   -- negative = money taken out
  note         text   NOT NULL DEFAULT '' CHECK (char_length(note) <= 200)
);
CREATE INDEX sinking_contributions_fund ON sinking_contributions (fund_id, on_date);

-- ------------------------------------------------------------------ pending receivable / payable
CREATE TABLE pending_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  direction    text        NOT NULL CHECK (direction IN ('receivable','payable')),
  counterparty text        NOT NULL CHECK (char_length(counterparty) BETWEEN 1 AND 100),
  person_id    uuid        REFERENCES people(id) ON DELETE SET NULL,
  description  text        NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
  amount_minor bigint      NOT NULL CHECK (amount_minor > 0),
  due_on       date,
  status       text        NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled','written_off')),
  currency     char(3)     NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pending_items_household ON pending_items (household_id, status);

CREATE TABLE pending_settlements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id      uuid   NOT NULL REFERENCES pending_items(id) ON DELETE CASCADE,
  on_date      date   NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  note         text   NOT NULL DEFAULT '' CHECK (char_length(note) <= 200)
);
CREATE INDEX pending_settlements_item ON pending_settlements (item_id);

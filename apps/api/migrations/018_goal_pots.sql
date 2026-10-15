-- 018_goal_pots: a goal can be divided into smaller targets with their own dates (the household may call them
-- pots, buckets or chests; that is only a label in the interface).

CREATE TABLE goal_pots (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  goal_id      uuid        NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  target_minor bigint      NOT NULL CHECK (target_minor > 0),
  target_date  date,
  color        text        NOT NULL DEFAULT '#0b7a57' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  notes        text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  sort         integer     NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX goal_pots_goal ON goal_pots (goal_id, sort);

-- money put into a pot (positive) or taken back out (negative)
CREATE TABLE goal_pot_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pot_id       uuid   NOT NULL REFERENCES goal_pots(id) ON DELETE CASCADE,
  on_date      date   NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  note         text   NOT NULL DEFAULT '' CHECK (char_length(note) <= 200)
);
CREATE INDEX goal_pot_entries_pot ON goal_pot_entries (pot_id, on_date);

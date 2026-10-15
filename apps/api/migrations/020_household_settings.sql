-- 020_household_settings: the rules of thumb that used to be numbers inside queries (time zone, fiscal year,
-- how old an exchange rate may be, when an insight speaks up...). One row per household; anything not stored
-- falls back to the defaults in packages/core/src/settings.ts, so a missing row is never a problem.
CREATE TABLE household_settings (
  household_id uuid PRIMARY KEY REFERENCES households(id) ON DELETE CASCADE,
  settings     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid        REFERENCES users(id) ON DELETE SET NULL
);

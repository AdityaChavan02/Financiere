-- 035_import_contract: every statement batch records what was proved about it. "verified" means its balance column
-- was checked row by row and adds up to the stated period, opening and closing; "unverified" means the file had no
-- usable balance column, so nothing could be proved. Batches imported before this change are unverified, because
-- nothing was checked for them. Additive only.
ALTER TABLE import_batches
  ADD COLUMN IF NOT EXISTS verification text NOT NULL DEFAULT 'unverified'
    CHECK (verification IN ('verified', 'unverified')),
  ADD COLUMN IF NOT EXISTS period_from date,
  ADD COLUMN IF NOT EXISTS period_to date,
  ADD COLUMN IF NOT EXISTS opening_minor bigint,
  ADD COLUMN IF NOT EXISTS closing_minor bigint;

-- 039_import_repairs: a statement the person repaired before importing (a row corrected, removed or added to make the
-- balances add up) says how many repairs were used, so the batch keeps the record. Additive only.
ALTER TABLE import_batches ADD COLUMN IF NOT EXISTS repairs_applied integer NOT NULL DEFAULT 0 CHECK (repairs_applied >= 0);

-- 012_import_sessions: a file is read and kept as a reviewable "staged" import before anything is written,
-- and an import may cover several accounts and trades. See docs/sure-audit/009-import-export.md.

CREATE TABLE import_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id       uuid        REFERENCES users(id) ON DELETE SET NULL,
  format        text        NOT NULL,
  filename      text        NOT NULL DEFAULT '',
  staged        jsonb       NOT NULL,
  status        text        NOT NULL DEFAULT 'staged' CHECK (status IN ('staged','committed')),
  batch_id      uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '1 day'
);
CREATE INDEX import_sessions_household ON import_sessions (household_id, created_at DESC);

-- an import can span accounts (a QIF with several), so the batch is no longer tied to one
ALTER TABLE import_batches ALTER COLUMN account_id DROP NOT NULL;
ALTER TABLE import_batches ADD COLUMN format text NOT NULL DEFAULT 'csv';
ALTER TABLE trades ADD COLUMN import_batch_id uuid REFERENCES import_batches(id) ON DELETE CASCADE;
CREATE INDEX trades_batch ON trades (import_batch_id) WHERE import_batch_id IS NOT NULL;

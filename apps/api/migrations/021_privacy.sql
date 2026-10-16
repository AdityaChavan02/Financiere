-- 021_privacy: a record of what each person agreed to, proof that a household was erased, and a controlled way
-- to erase audit rows (the audit log stays append-only for everything else).

-- The audit log blocks UPDATE and DELETE. Erasing a household is the one legitimate reason to remove its rows,
-- and it does so by switching on a transaction-local setting that only the erasure routine sets.
CREATE OR REPLACE FUNCTION audit_events_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('financer.erasure', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TABLE consents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         text        NOT NULL CHECK (kind IN ('terms', 'privacy', 'assistant_model')),
  version      text        NOT NULL CHECK (char_length(version) BETWEEN 1 AND 40),
  granted      boolean     NOT NULL,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consents_user ON consents (user_id, kind, at DESC);

-- No names, ids or amounts: only a one-way fingerprint of the household and counts, enough to show it happened.
CREATE TABLE erasure_receipts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint  text        NOT NULL,
  erased_at    timestamptz NOT NULL DEFAULT now(),
  rows_removed jsonb       NOT NULL DEFAULT '{}'::jsonb,
  files_removed integer    NOT NULL DEFAULT 0
);

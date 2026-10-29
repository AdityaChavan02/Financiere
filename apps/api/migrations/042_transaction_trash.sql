-- 042_transaction_trash: a deleted transaction (and the other leg of a transfer, with its tags and splits) is kept here
-- for 30 days so a delete can be undone. Rows are put back exactly as they were. Additive only.
CREATE TABLE transaction_trash (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payload      jsonb       NOT NULL,
  deleted_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transaction_trash_household ON transaction_trash (household_id, deleted_at);

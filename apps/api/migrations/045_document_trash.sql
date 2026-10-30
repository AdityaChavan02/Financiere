-- 045_document_trash: a deleted document's row is kept here for 30 days so the delete can be undone. The encrypted file stays
-- where it is until the 30 days pass, then both go. Additive only.
CREATE TABLE document_trash (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  storage_key  text        NOT NULL,
  payload      jsonb       NOT NULL,
  deleted_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_trash_household ON document_trash (household_id, deleted_at);

-- 046_transaction_tombstones: when a person deletes a transaction that came from a file, its stable key is remembered here, so
-- importing the same statement again does not bring back what they deleted on purpose. Undoing the delete forgets the key.
-- Additive only.
CREATE TABLE transaction_tombstones (
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  account_id   uuid        NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  external_key text        NOT NULL,
  deleted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, external_key)
);
CREATE INDEX transaction_tombstones_household ON transaction_tombstones (household_id);

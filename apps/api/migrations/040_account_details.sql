-- 040_account_details: the details a bank prints on a statement (customer ID, account number, holder, address, branch,
-- phone, IFSC...). Each value is stored sealed (AES-256-GCM, the install's field key) with a keyed fingerprint so a
-- repeat statement can be compared without opening everything. One CURRENT value per account and field; when a value
-- changes the old one is kept as history (is_current = false), and an unchanged value only moves last_seen, so a
-- statement uploaded again never creates a duplicate. Additive only.
CREATE TABLE account_details (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  account_id    uuid        NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  field         text        NOT NULL CHECK (field IN (
                  'accountNumber', 'customerId', 'holderName', 'jointHolders', 'branch', 'address', 'city', 'state',
                  'postcode', 'phone', 'email', 'ifsc', 'micr', 'accountOpenDate', 'accountStatus', 'odLimit',
                  'nomination', 'bankContact')),
  value_enc     text        NOT NULL,
  value_hash    text        NOT NULL,
  is_current    boolean     NOT NULL DEFAULT true,
  first_seen    date        NOT NULL,
  last_seen     date        NOT NULL,
  source        text        NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (last_seen >= first_seen)
);
CREATE UNIQUE INDEX account_details_current ON account_details (account_id, field) WHERE is_current;
CREATE INDEX account_details_account ON account_details (account_id);

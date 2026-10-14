-- 002_people_documents: the family tree, identity details (encrypted), and documents.
--
-- Identity numbers (PAN, passport, licence, phone, address, extra ids) are stored ONLY as AES-256-GCM
-- ciphertext produced by the API (`*_enc` columns). A database dump or backup alone reveals none of them;
-- the key lives in the API's environment, never in the database.

CREATE TABLE people (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id     uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id          uuid        REFERENCES users(id) ON DELETE SET NULL,   -- the login of this person, if any
  name             text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  relationship     text        NOT NULL DEFAULT 'other' CHECK (relationship IN (
                     'self','spouse','partner','son','daughter','father','mother','brother','sister',
                     'grandfather','grandmother','grandson','granddaughter',
                     'father_in_law','mother_in_law','son_in_law','daughter_in_law','other')),
  gender           text        NOT NULL DEFAULT '' CHECK (gender IN ('','female','male','other')),
  dob              date,
  expected_on      date,                                              -- due date for a child not yet born
  blood_group      text        NOT NULL DEFAULT '' CHECK (char_length(blood_group) <= 5),
  father_id        uuid        REFERENCES people(id) ON DELETE SET NULL,
  mother_id        uuid        REFERENCES people(id) ON DELETE SET NULL,
  spouse_id        uuid        REFERENCES people(id) ON DELETE SET NULL,
  passport_expiry  date,
  licence_expiry   date,
  pan_enc          text,
  aadhaar_last4_enc text,
  passport_no_enc  text,
  licence_no_enc   text,
  phone_enc        text,
  address_enc      text,
  other_ids_enc    text,                                              -- sealed JSON object {"voter id": "..."}
  notes            text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  active           boolean     NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (father_id IS NULL OR father_id <> id),
  CHECK (mother_id IS NULL OR mother_id <> id),
  CHECK (spouse_id IS NULL OR spouse_id <> id)
);
CREATE INDEX people_household ON people (household_id);
CREATE UNIQUE INDEX people_user_unique ON people (user_id) WHERE user_id IS NOT NULL;

-- who an account belongs to (optional): per-person balances and visibility
ALTER TABLE accounts ADD COLUMN owner_person_id uuid REFERENCES people(id) ON DELETE SET NULL;
CREATE INDEX accounts_owner ON accounts (owner_person_id) WHERE owner_person_id IS NOT NULL;

CREATE TABLE documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  person_id     uuid        REFERENCES people(id) ON DELETE CASCADE,
  account_id    uuid        REFERENCES accounts(id) ON DELETE SET NULL,
  title         text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  doc_type      text        NOT NULL DEFAULT 'other' CHECK (doc_type IN
                  ('identity','statement','invoice','insurance','tax','agreement','medical','education','other')),
  mime          text        NOT NULL,
  size_bytes    bigint      NOT NULL CHECK (size_bytes >= 0),
  sha256        text        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key   text        NOT NULL,            -- file name on disk (encrypted at rest); never a user-supplied path
  expiry_on     date,
  uploaded_by   uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_household ON documents (household_id, created_at DESC);
CREATE INDEX documents_person ON documents (person_id) WHERE person_id IS NOT NULL;
CREATE INDEX documents_expiry ON documents (household_id, expiry_on) WHERE expiry_on IS NOT NULL;

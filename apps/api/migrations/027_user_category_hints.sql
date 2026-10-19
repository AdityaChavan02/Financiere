-- User-approved corrections are stored as keyed fingerprints, not raw statement descriptions.
CREATE TABLE user_category_hints (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  descriptor_hash varchar(64) NOT NULL CHECK (char_length(descriptor_hash) = 64),
  category_id uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, descriptor_hash)
);
CREATE INDEX user_category_hints_household ON user_category_hints (household_id, user_id);

-- 043_household_intent_examples: what Warren has learned from this household. When Warren is unsure and the person taps what
-- they meant, or corrects a reading, the sentence and the intent are kept here on this computer so the same wording is
-- understood next time. The sentence is sealed with the install's field key and a keyed fingerprint stops duplicates; nothing
-- is sent anywhere, it is part of the household's backup, and erasing the household erases it. Additive only.
CREATE TABLE household_intent_examples (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id       uuid        REFERENCES users(id) ON DELETE SET NULL,
  text_enc      text        NOT NULL,
  text_hash     text        NOT NULL,
  intent        text        NOT NULL CHECK (char_length(intent) BETWEEN 2 AND 60),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (household_id, text_hash)
);
CREATE INDEX household_intent_examples_hh ON household_intent_examples (household_id, created_at DESC);

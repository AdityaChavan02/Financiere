-- User-owned, encrypted assistant memories. Vectors are derived data and only populated with model consent.
CREATE TABLE assistant_memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('preference','goal','correction','context')),
  content_cipher text NOT NULL,
  embedding vector(768),
  embedding_model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  CHECK ((embedding IS NULL) = (embedding_model IS NULL))
);
CREATE INDEX assistant_memories_owner ON assistant_memories (user_id, household_id, updated_at DESC);

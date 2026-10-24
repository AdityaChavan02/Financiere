-- 034_device_tokens: the desktop app's "Remember me on this computer": one revocable token per computer. Only the hash
-- is stored; the token itself lives encrypted in a file on that computer. Additive only.
CREATE TABLE device_tokens (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   bytea       NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at   timestamptz NOT NULL
);
CREATE INDEX device_tokens_user ON device_tokens (user_id);

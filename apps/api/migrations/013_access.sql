-- 013_access: second factor, passkeys, single sign-on, API keys, invitations, password resets,
-- and account-level sharing.
--
-- Everything that can sign someone in is stored as a hash or sealed: session, challenge, reset,
-- invitation and API-key tokens by SHA-256 (the raw value exists only in the response that created
-- it); the authenticator secret under the field key.

ALTER TABLE users
  ADD COLUMN totp_secret        text,                 -- sealed with the field key, context user.totp
  ADD COLUMN totp_enabled_at    timestamptz,
  ADD COLUMN totp_last_step     bigint,               -- last accepted 30-second step: a code is single-use
  ADD COLUMN password_changed_at timestamptz;
-- people who only ever sign in through single sign-on or a passkey have no password
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

CREATE TABLE mfa_recovery_codes (
  user_id    uuid  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  bytea NOT NULL,
  used_at    timestamptz,
  PRIMARY KEY (user_id, code_hash)
);

-- password was right, second step still pending
CREATE TABLE login_challenges (
  token_hash  bytea PRIMARY KEY,
  user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  attempts    int         NOT NULL DEFAULT 0
);
CREATE INDEX login_challenges_expiry ON login_challenges (expires_at);

CREATE TABLE api_keys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  prefix        text        NOT NULL,                 -- first characters, so a key can be recognised in a list
  token_hash    bytea       NOT NULL UNIQUE,
  scope         text        NOT NULL CHECK (scope IN ('read','write')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  expires_at    timestamptz,
  revoked_at    timestamptz
);
CREATE INDEX api_keys_user ON api_keys (user_id);

CREATE TABLE invitations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  email         text        NOT NULL,
  role          text        NOT NULL CHECK (role IN ('admin','member','viewer')),
  token_hash    bytea       NOT NULL UNIQUE,
  invited_by    uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  accepted_at   timestamptz,
  revoked_at    timestamptz
);
CREATE UNIQUE INDEX invitations_one_open
  ON invitations (household_id, lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- issued by an owner or admin for a member who is locked out (no mail server is assumed)
CREATE TABLE password_resets (
  token_hash  bytea PRIMARY KEY,
  user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by  uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

CREATE TABLE webauthn_credentials (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id  text        NOT NULL UNIQUE,          -- base64url
  public_key     text        NOT NULL,                 -- base64url COSE key
  counter        bigint      NOT NULL DEFAULT 0,
  transports     text[]      NOT NULL DEFAULT '{}',
  name           text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz
);
CREATE INDEX webauthn_user ON webauthn_credentials (user_id);

-- one-shot challenges and OIDC authorisation state; short-lived, never reused
CREATE TABLE auth_states (
  key         text PRIMARY KEY,                        -- sha256 hex of the opaque handle
  kind        text        NOT NULL CHECK (kind IN ('passkey_register','passkey_login','sso')),
  user_id     uuid        REFERENCES users(id) ON DELETE CASCADE,
  data        jsonb       NOT NULL DEFAULT '{}',
  expires_at  timestamptz NOT NULL
);
CREATE INDEX auth_states_expiry ON auth_states (expires_at);

CREATE TABLE sso_identities (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issuer      text        NOT NULL,
  subject     text        NOT NULL,
  email       text        NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  UNIQUE (issuer, subject)
);
CREATE INDEX sso_identities_user ON sso_identities (user_id);

-- Account sharing. 'household' (the default, and what every existing account is) means everyone in
-- the household sees it, as before. 'private' means only its owner and the people it is shared with.
ALTER TABLE accounts
  ADD COLUMN owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN visibility    text NOT NULL DEFAULT 'household' CHECK (visibility IN ('household','private'));

CREATE TABLE account_shares (
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission  text NOT NULL CHECK (permission IN ('read','edit')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);
CREATE INDEX account_shares_user ON account_shares (user_id);

-- Can this person see this account? NULL person = the system itself (jobs), which sees everything.
-- Household accounts are visible to all; private ones to their owner and the people they are shared with.
-- Household owners and admins are NOT exempt: private means private.
CREATE FUNCTION acct_visible(acct uuid, person uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT person IS NULL OR acct IS NULL OR EXISTS (
    SELECT 1 FROM accounts x
     WHERE x.id = acct
       AND (x.visibility = 'household'
            OR x.owner_user_id = person
            OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = x.id AND s.user_id = person)))
$$;

-- Can this person change this account's data? Household accounts: any writer. Private: owner, or 'edit' share.
CREATE FUNCTION acct_editable(acct uuid, person uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT person IS NULL OR acct IS NULL OR EXISTS (
    SELECT 1 FROM accounts x
     WHERE x.id = acct
       AND (x.visibility = 'household'
            OR x.owner_user_id = person
            OR EXISTS (SELECT 1 FROM account_shares s
                        WHERE s.account_id = x.id AND s.user_id = person AND s.permission = 'edit')))
$$;

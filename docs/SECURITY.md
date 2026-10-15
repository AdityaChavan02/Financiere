# Security

- Sessions: opaque random token in an HttpOnly cookie, only its SHA-256 stored; argon2id passwords; CSRF custom header; rate limiting; helmet and a strict CSP at nginx.
- Roles: owner, admin, member, viewer; checked per route; all queries are household-scoped.
- Encryption: identity fields and documents use AES-256-GCM with context-bound AAD; the key comes from the environment, never the database. Back up the key separately; without it those fields are unrecoverable.
- Audit: append-only `audit_events` (database trigger blocks update/delete).
- Exports: CSV cells are formula-neutralised; negative numbers stay numeric.
- Container: read-only API filesystem, dropped capabilities, loopback-only port.
- Second step: authenticator-app codes (RFC 6238; single-use per 30-second step; secret sealed with the field key), 8 single-use recovery codes stored as hashes, passkeys (WebAuthn, user verification required, counter checked), OpenID Connect single sign-on (PKCE, state, nonce, verified ID token; only linked, invited or verified-email people can sign in).
- Tokens: sessions, second-step challenges, invitations, reset links and API keys are random and stored only as SHA-256; shown once. API keys are read or write scoped, expire, are revocable, cannot change security settings, and are not subject to CSRF because the browser never sends them by itself.
- Private accounts: hidden in SQL (`acct_visible` / `acct_editable`) from everyone but the owner and the people shared with, including household admins. The sealed whole-household backup is owner-only.
- Sign-in attempts are rate limited (`LOGIN_RATE_LIMIT_PER_MINUTE`, default 10 a minute per client); five wrong second-step codes burn the challenge.
- Not yet: field-level key rotation tooling, email confirmation, SAML, external security audit.

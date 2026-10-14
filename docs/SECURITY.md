# Security

- Sessions: opaque random token in an HttpOnly cookie, only its SHA-256 stored; argon2id passwords; CSRF custom header; rate limiting; helmet and a strict CSP at nginx.
- Roles: owner, admin, member, viewer; checked per route; all queries are household-scoped.
- Encryption: identity fields and documents use AES-256-GCM with context-bound AAD; the key comes from the environment, never the database. Back up the key separately; without it those fields are unrecoverable.
- Audit: append-only `audit_events` (database trigger blocks update/delete).
- Exports: CSV cells are formula-neutralised; negative numbers stay numeric.
- Container: read-only API filesystem, dropped capabilities, loopback-only port.
- Not yet: MFA/passkeys, field-level key rotation tooling, external security audit.

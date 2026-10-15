# Sure audit 010 — sign-in, second step, SSO, API keys, people, sharing

## session.rb, sessions_controller, mfa_controller, user.rb (otp_*), password_resets, invitations → `013_access.sql`, `routes/auth.ts`, `routes/security.ts`, `routes/members.ts`, `totp.ts`, `second-factor.ts`
- **Why**: a finance app holds the most sensitive data a family has; the second step and clean
  recovery are what separate a toy from something you can leave on a server.
- **How (Sure)**:
  - Rails sessions with a `Session` row per device; `has_secure_password`; TOTP through the `rotp`
    gem with `otp_secret` encrypted by ActiveRecord encryption; backup codes stored as an array on
    the user; MFA step held in the Rails session (`mfa_user_id`).
  - Password reset by emailed signed token (`generates_token_for`, 15 minutes). Invitations: token
    in the table, accepted by an already-existing user *or* a new one, then the user is moved to the
    family.
  - Roles: guest / member / admin / super_admin; the first user of an instance is super_admin.
- **Financer**:
  - **TOTP** is RFC 6238 in 80 lines of `node:crypto` (no dependency to audit). The secret is sealed
    with the field key (context `user.totp`), a code is **single-use per 30-second step**
    (`totp_last_step`, updated atomically so two racing submissions cannot both pass), ±1 step for
    drift. Eight recovery codes, stored as SHA-256, each spent on use.
  - The password step does not create a session when a second step is on: it returns a 5-minute
    one-use *challenge* (stored hashed). Five wrong codes burn the challenge. The same message is
    returned for every failure.
  - Changing a password, resetting one, or disabling a person ends all their sessions (a changed
    password keeps only the device you are on).
  - **No mail server is assumed.** An invitation or reset gives the owner a link to hand over (token
    shown once, stored hashed, 7 days / 24 hours, single use). SMTP can be added later as a way of
    *delivering* the same link.
  - Roles stay owner / admin / member / viewer. An admin manages members and viewers; only the owner
    changes an admin; the owner cannot be demoted or disabled here; nobody changes themselves.
  - Security settings need a person at the keyboard: an API key cannot create keys, turn off the
    second step or change a password.
- **Not carried over**: email confirmation (no mail), impersonation (a private install has no
  support team), `super_admin` (one household per install; multi-household SaaS gets its own layer).

## webauthn_credential.rb, passkey_sessions_controller → `routes/passkeys.ts`
- **Financer**: discoverable credentials with user verification required (so one touch is
  possession + inherence and stands in for the second step), `@simplewebauthn/server` for the
  cryptography, single-use challenges kept 5 minutes, signature counter checked (a cloned key
  fails), origin and RP id taken from `PUBLIC_URL` or the request. Tested with a software
  authenticator (CBOR + ES256) against registration, sign-in, replay, wrong origin and counter
  regression. Refuses to remove the last way to sign in.
- **Limit**: browsers require a domain name (or `localhost`) as the RP id, not a bare IP. Over a
  LAN address, use the machine's name or put it behind a hostname.

## oidc_identity.rb, sso_provider.rb, auth_config.rb, oidc/* → `routes/sso.ts`
- **How (Sure)**: many providers configured in the database by an admin (Google, GitHub, OIDC,
  SAML), JIT provisioning with group mapping, an audit log and an identity-block table.
- **Financer**: one OpenID Connect provider from the environment (`OIDC_ISSUER`, `OIDC_CLIENT_ID`,
  `OIDC_CLIENT_SECRET`, `PUBLIC_URL`). Authorization code + PKCE (S256), state and nonce, ID token
  verified with `jose` against the provider's published keys (issuer, audience, expiry, nonce).
  **Nobody is created from nothing**: sign-in works only for a linked identity, a *verified* email that
  matches an existing person, or a pending invitation. Unverified email never matches. The provider is
  trusted to have done the second step.
- **Tested** against an in-test OpenID provider (discovery, JWKS, token endpoint, RS256).
  **Not tested** against Google/Microsoft/Authentik themselves; the flow is standard, but the first real
  provider needs one smoke test by the owner.
- **Not carried over**: SAML, several providers at once, group-to-role mapping, runtime configuration
  from the UI.

## api_key.rb, api/v1/* → `routes/security.ts`, the bearer hook in `app.ts`
- **How (Sure)**: keys stored *in plain text* (deterministically encrypted so they can be looked up and
  shown again), one scope `read` or `read_write`, a REST API of ~40 controllers written by hand.
- **Financer**: `fnc_` + 32 random bytes, shown once, **stored as a SHA-256**, so a leaked database
  cannot be replayed. Scope `read` or `write`, optional expiry, revocable, last-used time, 20 per
  person. A read key is refused on every non-GET (action runs are re-issued as ordinary requests with
  the same key, so a read key reading through the Action Registry still cannot write). Bearer requests
  carry no cookie so CSRF does not apply. The **REST API is the app's own API** (one surface, not a
  second hand-written one), described by `GET /api/actions` for the typed part.
- **Not carried over**: a separate versioned API namespace; OAuth2 provider endpoints for third-party apps
  (the "monitoring" key source in Sure).

## account_share.rb, budget_share.rb, family `auto_share_existing_accounts_with` → `sharing.ts`, `acct_visible()` / `acct_editable()`
- **Why**: couples want some accounts together (joint, household) and some theirs alone. Sure models this
  with an owner per account and `AccountShare` rows (full_control / read_write / read_only), a
  `BudgetShare` per person, and scopes `accessible_by(user)` on every query.
- **Financer**:
  - Every account is `household` (visible to all, the default and what every existing account is) or
    `private` (owner + the people it is shared with). A share is **read** (see) or **edit** (add and
    change its transactions). Settings of a private account (rename, delete, who sees it) are the owner's.
    Household owners and admins get *no* special access to a private account: private means private.
  - Enforced in SQL by two functions, `acct_visible(account, person)` and `acct_editable(...)`, at
    every place that reads or changes account-bound data: account list/detail/valuations, transactions
    (list, search, create, change, delete, bulk, transfers, splits, attachments), the dashboard, budgets
    (spend and income), goals (a goal touching a hidden account is hidden), bills and subscriptions,
    investments, transfers review, imports (batches, targets), every export, category counts and
    merchant counts. A person's numbers are the numbers of the accounts *they* can see.
  - A transfer needs both legs changeable; deleting one leg never leaves half a transfer; viewers never
    write whatever their share says. The sealed whole-household backup is owner-only because it holds
    everything, private accounts included.
  - Accounts created before sharing have no owner. The household owner or an admin can claim one
    (and so make it private); a member cannot.
  - Tested with owner, admin, member and viewer against ~20 read and write paths.
- **Not carried over (yet)**:
  - **Per-person budgets** (`BudgetShare`): budgets are still one set per household; a person's *spend* is
    already computed from their visible accounts, so shared accounts show up for whom they should. Private
    budgets per person are a separate model.
  - A UI to see *what* a share exposes beyond the account sharing dialog.

## Other things that exist only here
- `LOGIN_RATE_LIMIT_PER_MINUTE` (default 10) for sign-in, second step and passkey.
- `PUBLIC_URL` and `WEBAUTHN_RP_ID` for passkeys and single sign-on behind a proxy.
- Backup includes the second-step secret (re-sealed under the target key), recovery-code hashes,
  passkeys, SSO links and shares; never sessions, API keys, invitations or reset links.

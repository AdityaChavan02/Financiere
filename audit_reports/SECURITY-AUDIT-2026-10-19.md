# Security and calculation audit, 2026-10-19

Scope: the code in `apps\financer-design` (branch `design-v2` plus its uncommitted work, the newest version of the app), the live
code in `apps\financer` (`main`), both databases, the deploy files. Nothing was changed while auditing; every test below was
read-only or ran against the throw-away test stack on port 3299.

## 0. Where the work is (read first)

| | Live `apps\financer` (port 3200) | Design copy `apps\financer-design` (port 3300) |
|---|---|---|
| Committed | everything through "Bind main Financiere app to port 3200" (10-18) | through "Improve transaction categorization..." (10-17) |
| Uncommitted | 11 files that import `assistant-memory.ts`, `merchant-hints.ts`, `routes/userPreferences.ts`, `routes/assistantMemories.ts`, **which do not exist in this folder** | 33 files, including those four files and migrations 027, 028 |
| Builds today? | **No**: the API would fail to compile if rebuilt | Yes |
| Database | migrations to 025; no transactions added since 10-15 | migrations to 028; 116 transactions added on 10-17 and 10-18 |

Nothing was deleted. To keep all of it safely, the uncommitted work in the design copy should be committed there, and the live
folder either gets the four missing files plus 027/028 or its uncommitted edits are set aside until the merge.

## 1. Are the calculations right?

**Yes, the tally is correct.** Checked directly against the data:

- Every account's stored running total equals the sum of its transactions: **0 mismatches** in both databases.
- On port 3300 the demo household's dashboard says received ₹1,76,850.00 and total spent ₹1,31,883.72 for 1–19 October; a
  direct sum over the ledger gives exactly the same, and it includes the new rows (₹28,350 in, ₹21,127.72 out).

**Why it looked as if nothing changed:**

1. **The new transactions are in the design copy (3300), not the live app (3200).** They are separate databases on purpose;
   adding a transaction on one never changes the other.
2. **"Left to spend" ignores spending without a category when budgets exist.** With budgets, it only subtracts spending in
   budgeted categories; everything else goes to "spent outside budgets". 110 of the 116 new rows have no category, so
   "Left to spend" stayed the same. The figure is calculated as designed, but the design hides real spending. Recommendation
   (product decision): count uncategorised spending against left-to-spend, or show "₹X not yet in a category" right beside it.
3. The dashboard's headline "spent" in budget mode is spending in budgeted categories (₹29,194), not total spending
   (₹1,31,883.72); both are returned, and the screen should make clear which one it is showing.

## 2. Findings, most serious first

**Status 2026-10-19:** F1 and F2 are fixed in the design copy (commits 8255bc0, 1397639; tests in
`apps/api/test/security-fixes.test.ts`; deployed on port 3300, the forged-address test now stops at 10). The live app on port
3200 still has both until the fix is carried over. F3 to F8 are open.

### F1 High: anyone can write into other households through backup restore
`POST /api/restore` (`routes/backup.ts:55`) needs **no sign-in** when `REGISTRATION=open`, **which is what the live
`deploy/.env` sets**. The attacker chooses the passphrase, so they can build any backup. `restoreBackup`
(`backup-service.ts:307`) checks only that the backup's household id and e-mails are new; it then inserts **every row as given**
(`jsonb_populate_recordset`), and never checks that each row's `household_id`, `user_id` or `account_id` belongs to the household
being restored. Tables it accepts include `webauthn_credentials`, `sso_identities`, `account_shares`, `transactions`.
Given one victim id (a user or account UUID), an attacker could add their own passkey to a victim's sign-in (account takeover),
share a victim's account to themselves, or insert transactions that change a victim's balances. UUIDs are hard to guess, which
is the only thing in the way. Verified by reading the code; not exploited.
Fix: require a signed-in owner for restore into a non-empty install (or `REGISTRATION=first` with an empty database only);
rewrite every id on restore (or reject any row whose household/user/account is not in the backup); never restore credential tables.

### F2 Medium-High: the sign-in limit can be bypassed (tested)
The API trusts every `X-Forwarded-For` value (`app.ts`, `trustProxy: true`), and nginx passes the client's own header through
(`$proxy_add_x_forwarded_for`). Test on the throw-away stack: 14 wrong passwords from one address were stopped after 10
(`429`); with a different made-up `X-Forwarded-For` on each try, all 14 were accepted (`401`, never `429`). Passwords can be
guessed without limit, and there is no per-account lockout.
Fix: nginx `proxy_set_header X-Forwarded-For $remote_addr;` and trust exactly one proxy hop; add a per-e-mail limit.

### F3 Medium: no database-level separation between households
No foreign key ties a row to its own household (`transactions.account_id REFERENCES accounts(id)`, not
`(household_id, id)`), and there is no row-level security. Every one of the ~700 queries must remember the household filter; the
sweep of id-based lookups found none missing, but one mistake (or F1) crosses households silently.
Fix: composite foreign keys on the main tables, or Postgres row-level security keyed on a per-request setting.

### F4 Medium: exported CSV files can carry spreadsheet formulas
`Papa.unparse` is used without `escapeFormulae` (`routes/export.ts:99`, `routes/backup.ts:104`). The business books export
(`books.ts:766`) already escapes cells with `safeCell`; the household exports do not. A payee such as `=HYPERLINK("http://…","Refund")` from a bank statement becomes a live formula when the export is
opened in Excel. The `.xlsx` export is safe (cells are written as text).
Fix: `Papa.unparse(rows, { escapeFormulae: true })`, or reuse `safeCell`.

### F5 Medium: spreadsheet import uses an unofficial package and parses without a time limit
The legacy Excel import added `@e965/xlsx@0.20.3`, a community re-publication of SheetJS (pinned with an integrity hash, which
is good), not the publisher's own distribution. It parses untrusted files of up to 25 MB, including any HTML, on the API's main
thread, so one crafted file can stall the API for every user.
Fix: take SheetJS from its official distribution (or keep `exceljs` for .xlsx and a small BIFF reader for .xls); parse in a
worker thread with a time limit; lower the size limit for spreadsheets. Note the licence in the compliance register.

### F6 Low: things that are fine on one machine but not when hosted
- Live `deploy/.env` has `REGISTRATION=open` (anyone who reaches the address can create a household), and the demo login,
  whose password is in the source code, exists in the live database.
- The design copy's `.env` reuses the live encryption key (set up that way so the snapshot stays readable). Fine for a local
  copy; give a hosted copy its own key.
- `COOKIE_SECURE=false`: correct for `http://127.0.0.1`, must be `true` behind HTTPS.

### F7 Low: financial data stays in the browser after a session ends
The offline cache (`lib/persist.ts`, IndexedDB) is wiped on sign-out, but if a session simply expires it keeps up to 7 days of
figures on the device. Onboarding answers (banks, merchant examples) in `localStorage` are never wiped.
Fix: wipe both when `/api/auth/me` answers 401, and on sign-out.

### F8 Low: some attachment downloads fail
`routes/organise.ts:370` puts the original file name into the download header unchanged; a name with `"` or non-Latin letters
breaks the header and the download fails. Fix: clean it as `documents.ts:263` does, or use `filename*=UTF-8''…`.

### F9 Info
- `pnpm audit --prod`: 1 moderate (`uuid` < 11.1.1 via `exceljs`); not reachable (only random UUIDs are made).
- The new migrations 027/028 skip 026; the runner sorts by name, so this is harmless.
- Outside this app: the separate Sure app listens on `0.0.0.0:3100`, i.e. it is reachable from the local network.

## 3. What is already done well
Parameterised SQL everywhere (the few built strings use fixed column lists); argon2id passwords with equal cost for unknown
users; sessions stored only as hashes, all ended on password change; CSRF header on every change; read-only API keys enforced
centrally; strict CSP and frame/sniffing headers; uploads typed from their bytes, encrypted at rest, path-guarded; single
sign-on with PKCE, state and nonce; the assistant can only propose changes, and treats tool output and memories as data;
assistant memories encrypted and scoped to their owner; new category hints stored as keyed hashes, not raw text;
checksum-verified migrations; audit log on sensitive actions.

## 4. Not covered
Not every one of the ~21,700 API lines was read; the audit combined pattern sweeps (SQL building, id-only lookups, XSS sinks,
storage, headers) with full reads of authentication, restore, uploads, the assistant, the new ChatGPT-era code and the dashboard
maths. No penetration test of the running live app, no review of the Sure app.

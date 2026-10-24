# Continuation prompt for the next assistant

Paste everything below the line into the next session.

---

You are continuing work on **Financiere**, a personal, family and business finance app for India. It runs on this
computer (a Windows desktop app built with Tauri, with a bundled Node engine on PGlite) and as a server build.

**Repo:** `C:\Users\Aditya\Desktop\Financiere`. Branch: the one named in the last commit message (pushed to origin).
Work on that branch. Do not push to `main` without asking.

**Read first, in this order:**
1. `audit_reports/REMAINING-WORK-AUDIT.md`: the atomic list of what is left, with status per item and the owner's decisions.
2. `audit_reports/PLAN-V2.md`: the phase plan, the owner's decisions (section 10) and progress (sections 9 and 11).
3. `audit_reports/PLAN-V3-ACCURACY.md`: the accuracy ideas, what was built, and measured numbers with their limits.

**Owner rules. These are binding.**
- Nothing is published, and no release is cut, until every phase is done and the owner says so. The release is one major
  update. Key rotation is the very last step before it.
- Statements must add up. A statement that does not add up is never written. There is no "import anyway". Repairs are
  offered instead. A file with no balance column is written and labelled "unverified".
- Dates are shown as DD/MM/YYYY everywhere.
- A row with a missing value is shown to the person with options: skip it, use the previous row's date, type the value,
  or cancel.
- The desktop asks for a password. "Remember me" is allowed; it is encrypted and bound to the device.
- Import works for any bank, and survives format changes. Infer the layout from the data and the arithmetic, never from bank
  names or header words.
- Every feature adds depth to the logic, never to the steps the user takes ("deep inside, simple outside").
- Before you build or change anything touching personal data, sign-in, third-party code, or AI features, read
  `docs/official` if it exists in this repo, or `audit_reports/PLAN-V2.md` section 2. Anything needing a CA, CFA or lawyer is
  built and flagged for sign-off, and is removed if they say no. Do not present it as final tax or legal advice.
- No trace of the previous reference app ("Sure") and no personal identity in anything the product ships. The developer's
  GitHub account name appears in the updater URL: that is an open decision, do not change it silently.
- Migrations are additive only. Reserved numbers: 033 (money core), 036 (platform). 035, 037 and 038 are used.
- A wrong category costs more than a blank. The categoriser answers only when it is sure.

**How to run the checks**
- Core: `cd packages/core && npx vitest run && npx tsc --noEmit`
- API (PGlite): `cd apps/api && TEST_DB=pglite npx vitest run` (the full run takes about ten minutes; run single files
  while iterating, e.g. `TEST_DB=pglite npx vitest run test/import-gate.test.ts`)
- Web: `cd apps/web && npx tsc --noEmit && npx vitest run`
- Desktop engine: `cd apps/desktop && npx vitest run`
- Rust (not run yet): `cd apps/desktop/src-tauri && cargo test`

**Editing gotcha:** do not write regular expressions with backslashes through a shell heredoc or a `node -e` string. The
backslashes get eaten (`\b` becomes a backspace control character). Use the editor tool for those edits, or build the
backslash with `String.fromCharCode(92)` in a script file. After any scripted edit, scan the touched files for control
characters.

**What to do next, in this order:**
1. **Staged formats run the gate.** QIF, OFX, Mint/YNAB/Actual, PDF text and scans commit through `commitStaged`
   (`apps/api/src/import-service.ts`) and `POST /api/import/sessions/:id/commit`. They have no per-row balances, so they are
   labelled unverified. Make the commit record `verification` and the period on the batch, and show every row before commit.
2. **Payee-grouped worklist ranked by rupees (O5).** Group uncategorised transactions by payee, sort by total rupees, allow
   select-all-matches and a date-bounded count.
3. **Import review category step (C-053)** and the apply-to-similar preview for learned categories (C-030, C-032).
4. **Repair search (A1).** For a statement that breaks at line k, enumerate the single-cause repairs (flip one sign, move a
   decimal point, swap debit and credit, drop a duplicated row, insert one missing row). Offer a repair only if it is the
   only one that makes every row and the closing balance agree. Show the repair options on screen, and the blank-date
   row options from owner rule 6.
5. **Retailer and apparel coverage.** See the section below.
6. **Money core (P4).** Write migration 033 first. Then merge goals, pots and sinking funds into one model; then fix the
   list in the audit.
7. **Platform (P5).** Merges, privacy items, due-bill notifications, UX trims.
8. **Browser click-through** of the Import page (the balance gate, continuity card, Dr/Cr selector) and the Transactions
   "Guess" badge. Then an installed-build test of remember-me with the real Windows Credential Manager. Then `cargo test`.
9. **Simulated-user run** again on the five personas in PLAN-V2 section 5.
10. Stop before key rotation and the release. Both need the owner's explicit approval.

**Retailer and apparel coverage.** The owner wants stores such as Westside, Pantaloons, Reliance Trends, Max, Shoppers
Stop, Lifestyle, Central, Zudio, Fabindia and Decathlon categorised instantly, as apparel or other obvious categories.
Public government datasets were searched and none was found that is clearly licensed for redistribution. The plan is
a curated, hand-written list of retailer and brand names mapped to categories, kept in the merchant dictionary
(`packages/core/src/merchantDictionary.ts`), reviewed by counsel. Check what is already there before adding; add
entries with tests (`merchantDictionary.test.ts`). Keep the coverage measure honest and report it.

**Report back** with: what changed, the test numbers, what was not verified, and any decision you need from the owner.
Do not claim something is done unless a test or a run shows it.

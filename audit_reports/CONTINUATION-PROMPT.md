# Continuation prompt for the next assistant

Paste everything below the line into the next session.

---

You are continuing work on **Financiere**, a personal, family and business finance app for India. It runs on this
computer as a Windows desktop app (Tauri 2, with a bundled Node engine on PGlite) and as a server build.

**Repo:** `C:\Users\Aditya\Desktop\Financiere`. Branch: `accuracy-import-gate` (pushed to origin, GitHub repo
AdityaChavan02/Financiere). Work on that branch. Do not push to `main` without asking. Commit and push as you go, with
the `Co-Authored-By` line the owner's tooling expects. Never commit secrets or the signing key (it lives outside the repo).

**Read first, in this order:**
1. `audit_reports/REMAINING-WORK-AUDIT.md`: the atomic list of what is left, with status per item and the owner's decisions.
2. `audit_reports/PLAN-V2.md`: the phase plan, owner decisions (section 10), progress (sections 9 and 11).
3. `audit_reports/PLAN-V3-ACCURACY.md`: the accuracy ideas, what was built, measured numbers and their limits.

**Where things stand (last commit on the branch: "Repair by proof: offer proven ways to make a statement add up"):**
- Done and tested: the balance gate on every import commit (no "import anyway"); continuity across imports; repair by
  proof (every proven explanation offered, the person chooses; count kept on the batch, migration 039); staged formats
  (QIF, OFX, Mint, YNAB, Actual, PDF text) record their period, show every row before commit, and are labelled
  unverified; the needs-a-category worklist on the Categories page; UPI handle reading; the household model, labelled as
  a guess; dates shown as DD/MM/YYYY; Dr/Cr column choosable on screen; named apparel chains regression-tested.
- Last measured: core 457 of 457 tests; web type-check clean; desktop engine 8 of 8. The full API run was in progress when
  this was written. Re-run it before relying on "API green".
- Not done: most of P4 (money core, which needs migration 033) and P5 (platform); the items listed in the audit as Open.

**Owner rules. These are binding.**
- Nothing is published, and no release is uploaded to the public releases repo, until every phase is done and the owner
  says so. Building an installer for the owner's own use is fine (`--no-publish`).
- Key rotation is the very last step before the release.
- Statements must add up. A statement that does not add up is never written. There is no "import anyway". Repairs are
  offered as proven explanations; the person chooses. A file with no balance column is written and labelled "unverified".
- Dates are shown as DD/MM/YYYY everywhere.
- A row with a missing value is shown to the person with options: skip it, use the previous row's date, type the value,
  or cancel. (Core reports these; the on-screen options are still open.)
- The desktop asks for a password. "Remember me" is allowed; it is encrypted and bound to the device.
- Import works for any bank and survives format changes. Infer the layout from the data and the arithmetic, never from
  bank names or header words.
- Every feature adds depth to the logic, never to the steps the user takes ("deep inside, simple outside").
- Anything needing a CA, CFA or lawyer is built and flagged for sign-off, and removed if they say no. Do not present it
  as final tax or legal advice.
- No trace of the previous reference app ("Sure") and no personal identity in anything the product ships. The developer's
  GitHub account name appears in the updater URL and the release script: an open decision, do not change it silently.
- Migrations are additive only. Used: 031, 032, 034, 035, 037, 038, 039. Reserved: 033 (money core), 036 (platform).
- A wrong category costs more than a blank. The categoriser answers only when it is sure.

**How to run the checks**
- Core: `cd packages/core && npx vitest run && npx tsc --noEmit`
- API (PGlite): `cd apps/api && TEST_DB=pglite npx vitest run`. The full run takes about ten minutes; while iterating run
  single files, e.g. `TEST_DB=pglite npx vitest run test/import-gate.test.ts`.
- Web: `cd apps/web && npx tsc --noEmit && npx vitest run`
- Desktop engine: `cd apps/desktop && npx vitest run`
- Rust: `cd apps/desktop/src-tauri && cargo test` (not run yet).

**Building the Windows installer (for the owner to install and try)**
- The release script runs the test gate first, then builds the web screens and the engine, signs the integrity manifest
  and the installer, and writes the update manifest. `--no-publish` stops before anything is uploaded.
- Command (from `apps/desktop`): `node scripts/release.mjs patch "C:\Users\Aditya\Desktop\Financiere-signing-key.pem" "Test build for the owner" --no-publish`
  Use `patch`, `minor`, or an explicit `x.y.z` for the version.
- The script edits the version in `apps/desktop/src-tauri/tauri.conf.json` and `Cargo.toml`. Commit those edits after a build.
- The installer appears under `apps/desktop/src-tauri/target/release/bundle/nsis/` (name `Financiere_<version>_x64-setup.exe`).
- Installing and running it on the owner's computer: only with the owner's go-ahead.
- The signing key needs its passphrase at the prompt. Never paste the key or passphrase into chat or into the repo.

**Editing gotcha:** do not write regular expressions with backslashes through a shell heredoc or a `node -e` string. The
backslashes get eaten (`\b` becomes a backspace control character). Use the editor tool for those edits, or build the
backslash with `String.fromCharCode(92)` in a script file. After any scripted edit, scan touched files for control
characters.

**What to do next, in this order:**
1. Confirm the full API suite is green on the branch; fix anything it shows.
2. Build the installer (above) with `--no-publish`, commit the version bump, push, and tell the owner where the file is.
   Do not install it on the owner's computer unless asked.
3. On-screen options for blank-date rows (owner rule 6). Core already reports these with the line named.
4. Apply-to-similar preview for learned categories (C-030, C-032) and the import review category step (C-053).
5. Retailer and apparel coverage: extend the hand-written list of smaller brands and regional chains in
   `packages/core/src/merchantDictionary.ts`, with tests. Report the coverage honestly.
6. Money core (P4): write migration 033 first, then merge goals, pots and sinking funds into one model, then the fixes in
   the audit.
7. Platform (P5): merges, privacy items, due-bill notifications, UX trims.
8. Browser click-through of the Import page (gate, continuity card, Dr/Cr selector, repair options) and the Categories
   worklist and Transactions "Guess" badge. Then an installed-build test of remember-me with the real Windows Credential
   Manager. Then `cargo test`.
9. Simulated-user run again on the five personas in PLAN-V2 section 5.
10. Stop before key rotation and the release. Both need the owner's explicit approval.

**Decisions the owner must make (do not decide these yourself):**
- Format cut or hide (QIF, Mint/YNAB/Actual, settings CSVs). Default in force: hide.
- Desktop lockout on a single-user computer.
- Developer GitHub account name in the shipped updater URL.
- Whether bank logos stay in the product pending counsel's review.
- Any item marked Expert in the audit (statutory calendar, capital-gains classes, cover sizing, GST notes, plan wording).

**Public retailer data:** no public government dataset of retailers with categories was found that is clearly licensed for
redistribution. Wikidata is the best candidate for a brand list, but its licence must be checked on wikidata.org before
use. OpenStreetMap data is ODbL (share-alike), which conflicts with a proprietary product. The working plan is a curated
list written by us, reviewed by counsel.

**Report back** with: what changed, the test numbers, what was not verified, the installer path if built, and any
decision you need from the owner. Do not claim something is done unless a test or a run shows it.

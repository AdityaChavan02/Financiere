# Continuation prompt for the next assistant

Paste everything below the line into the next session.

---

You are continuing work on **Financiere**, a personal, family and business finance app for India. It runs on this
computer as a Windows desktop app (Tauri 2, with a bundled Node engine on PGlite) and as a server build.

**Repo:** `C:\Users\Aditya\Desktop\Financiere`. Branch: `accuracy-import-gate` (pushed to origin, GitHub repo
AdityaChavan02/Financiere). Work on that branch. Do not push to `main` without asking. Commit and push as you go, with
the `Co-Authored-By` line the owner's tooling expects. Never commit secrets, the signing key (it lives outside the repo),
or the built installer (about 164 MB; it is git-ignored and handed over as a file).

**Read first, in this order:**
1. `audit_reports/REMAINING-WORK-AUDIT.md`: the atomic list of what is left, with status per item and the owner's decisions.
2. `audit_reports/PLAN-V2.md`: the phase plan, owner decisions (section 10), progress (sections 9 and 11).
3. `audit_reports/PLAN-V3-ACCURACY.md`: the accuracy ideas, what was built, measured numbers and their limits.

**Where things stand:**
- Installer: `Financiere_0.2.2_x64-setup.exe` was built and signed on 2026-10-25 with `--no-publish`. It is at
  `apps/desktop/src-tauri/target/release/bundle/nsis/`. Nothing was uploaded. Version bump committed.
- Tests on the branch: core 457 of 457; API full run 58 of 59 files passing, 419 tests passing, 4 skipped (the skips are
  pre-existing); web type-check clean; desktop engine 8 of 8.
- Merchant data:
  - `data/merchants/wikidata-india-consumer.json`: 336 India-linked consumer companies from Wikidata (CC0), each with its
    Wikidata ID, marked `review: true`. Built by `tools/merchants/fetch-wikidata.mjs`.
  - `data/merchants/brands-curated.json`: 16 brands checked one at a time against their own websites (method recorded per
    brand: `fetch` or `http`), plus 7 listed as unconfirmed with the reason. Only the 16 count as verified.
- Done in the app and tested: the balance gate on every import commit (no "import anyway"); continuity across imports;
  repair by proof (every proven explanation offered, the person chooses; count kept on the batch, migration 039); staged
  formats record their period, show every row before commit, and are labelled unverified; needs-a-category worklist on
  the Categories page; UPI handle reading; the household model, labelled as a guess; DD/MM/YYYY dates; Dr/Cr column
  choosable on screen; named apparel chains regression-tested.
- Not done: most of P4 (money core, which needs migration 033) and P5 (platform); the items marked Open in the audit.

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
- Brand data rules: a brand is "verified" only when its own page was read and matched the brand. Never add a brand
  from memory. Record the URL, the method and what the page said. Unconfirmed brands stay listed as unconfirmed.
- Do not treat any third-party claim as true until checked. Earlier, a pasted answer claimed a free dataset with NIC
  codes; the claim was wrong (the Hugging Face file has no industry codes and is paid).

**How to run the checks**
- Core: `cd packages/core && npx vitest run && npx tsc --noEmit`
- API (PGlite): `cd apps/api && TEST_DB=pglite npx vitest run`. The full run takes about ten minutes; while iterating, run
  single files, e.g. `TEST_DB=pglite npx vitest run test/import-gate.test.ts`.
- Web: `cd apps/web && npx tsc --noEmit && npx vitest run`
- Desktop engine: `cd apps/desktop && npx vitest run`
- Rust: `cd apps/desktop/src-tauri && cargo test` (not run yet).

**Building the Windows installer (for the owner to install and try)**
- From `apps/desktop`: `node scripts/release.mjs patch "C:\Users\Aditya\Desktop\Financiere-signing-key.pem" "Test build for the owner" --no-publish`
  Use `patch`, `minor`, or an explicit `x.y.z`. The build takes about 15 minutes; run it in the background and wait.
- The script edits the version in `apps/desktop/src-tauri/tauri.conf.json`, `Cargo.toml`, `package.json` and `Cargo.lock`.
  Commit those edits after a build.
- The output is `apps/desktop/src-tauri/target/release/bundle/nsis/Financiere_<version>_x64-setup.exe` and its `.sig`.
- Installing it on the owner's computer: only with the owner's go-ahead.
- The signing key needs its passphrase at the prompt. Never paste the key or passphrase into chat or into the repo.

**Brand list: how to extend it**
- The WebFetch tool is blocked by several large consumer sites (403, 429, timeouts). A plain request with a browser user
  agent often works where WebFetch does not. Use it, read the page title, the meta description and the footer company
  name, and record the method.
- Work in batches of about 15 to 20 brands. Priority sectors: apparel and footwear, groceries, electronics, food delivery,
  telecom, fuel, pharmacy, utilities, healthcare, education, travel. Then the rest of the Wikidata list.
- Put confirmed records in `data/merchants/brands-curated.json` and unconfirmed ones in its `unconfirmed` list with the
  reason. Commit each batch.
- Still unconfirmed: DMart (page title only), Bata (redirect), AJIO (403), Croma (403), Swiggy (empty page), Indian Oil
  (redirect), MedPlus (403). Retry them with the plain request method first.

**Government company data (decision pending):** the data.gov.in "Company Master Data" (Ministry of Corporate Affairs,
NDSAP, updated 13 Oct 2026) offers a zip download, but the page asks for a login. The owner has to sign in and download it
themselves; do not create an account for the owner. Once the file is placed in `data/raw/` (git-ignored), check whether it
has an industry (NIC) column before planning any use. If it has none, it cannot categorise retailers.

**Editing gotcha:** do not write regular expressions with backslashes through a shell heredoc or a `node -e` string. The
backslashes get eaten (`\b` becomes a backspace control character). Use the editor tool for those edits, or build the
backslash with `String.fromCharCode(92)` in a script file. After any scripted edit, scan touched files for control
characters.

**What to do next, in this order:**
1. Continue the brand list in batches (above). Report how many are verified and how many are not.
2. Retry the seven unconfirmed brands with the plain request method.
3. Confirm the full API suite is still green on the branch; fix anything it shows.
4. On-screen options for blank-date rows (owner rule 6). Core already reports these with the line named.
5. Apply-to-similar preview for learned categories (C-030, C-032) and the import review category step (C-053).
6. Money core (P4): write migration 033 first, then merge goals, pots and sinking funds into one model, then the fixes in
   the audit.
7. Platform (P5): merges, privacy items, due-bill notifications, UX trims.
8. Browser click-through of the Import page (gate, continuity card, Dr/Cr selector, repair options), the Categories worklist,
   and the Transactions "Guess" badge. Then an installed-build test of remember-me with the real Windows Credential
   Manager. Then `cargo test`.
9. Simulated-user run again on the five personas in PLAN-V2 section 5.
10. Stop before key rotation and the release. Both need the owner's explicit approval.

**Decisions the owner must make (do not decide these yourself):**
- Format cut or hide (QIF, Mint/YNAB/Actual, settings CSVs). Default in force: hide.
- Desktop lockout on a single-user computer.
- Developer GitHub account name in the shipped updater URL.
- Whether bank logos stay in the product pending counsel's review.
- Any item marked Expert in the audit (statutory calendar, capital-gains classes, cover sizing, GST notes, plan wording).
- Whether the owner will download the data.gov.in company file (see above).

**Report back** with: what changed, the test numbers, what was not verified, the installer path if built, and any
decision you need from the owner. Do not claim something is done unless a test or a run shows it.

---

## Update 2026-10-29 (added after the prompt above)

- Run the app in a browser with hot reload: `node tools/dev-browser.mjs` (engine on port 3201, screens on
  http://127.0.0.1:5173, data in `../Financiere-dev-data`, never the installed app's data). Use it to check screens
  instead of rebuilding the installer.
- Latest installer: 0.2.4 (licence bundled, `--license=<folder>` option on the release script). Release v0.2.4 on the
  private repo is Latest. Rust tests cover the bundled licence and the Windows Credential Manager key store.
- Rows that cannot be read now show choices on screen (Import page and setup). Done.
- New plan: `audit_reports/PLAN-V4-LANGUAGES-AND-VOICE.md` (languages, voice, Laya/JEV decision model). Read it before
  touching translation or voice. Fish Audio open weights are non-commercial; do not bundle them.
- Robustness list: `audit_reports/ROBUSTNESS-AND-REMAINING.md`. Keep adding odd rows to the generator
  (`packages/core/src/importing.generator.ts`) whenever a real file breaks.

## Update 2026-10-29 (plan v5)

- `audit_reports/PLAN-V5-SETUP-GUIDANCE-AUTOMATION.md` is the master plan for setup (multi-statement intake, automatic
  mapping, real previews), spoken walkthroughs, voice commands with a decision model, the atomic-step inventory, and
  automation for non-technical people. Section 9 has numbered steps S0 to S20 with exact instructions and checks;
  section 10 has the owner's 28 questions. Do not start a step that depends on an unanswered question.
- Licence rule for everything we ship: MIT, Apache-2.0, BSD, ISC, CC0, CC-BY or OFL only; no GPL, no non-commercial, no paid
  or metered services. Log each item in `docs/third-party/LICENCES.md` after reading its licence on its own page.

## Update 2026-10-29 (plan v6)

- `audit_reports/PLAN-V6-ANSWERS-RESEARCH-AND-STEPS.md` records the owner's 28 answers, the research (DeepOpen, voice stack,
  parsing libraries, measured parse speed), the new features (help and feedback form, voice pill, action preview, account
  details without duplicates, family, licensing design, automation catalogue) and steps R0 to R13 for the executing
  assistant. It replaces V5's step list where they differ. Round-two questions are in its section 10; do not start a step
  that depends on an unanswered one.
- Measured: the largest real statement (1,336 transactions) reads in about 0.2 s and analyses in about 0.15 s, so speed is
  not the problem; accuracy comes from the balance proof and tests. Do not rewrite the reader in another language without a
  benchmark (R0) that shows a gap.
- Licence facts to respect: weights licences differ from repository licences. Excluded: Fish Audio weights, F5-TTS weights,
  Meta MMS, Seamless, PyMuPDF (AGPL), IndicF5 (lineage unclear), current Piper (GPL), TEN VAD (extra conditions).


## 29/10/2026 - read this first

Owner decisions are in `audit_reports/DECISIONS-2026-10-29.md` (voice pill on by default, tester licences 3 months, languages = top 10 plus every state language, cloud AI deferred, strict commercially-free licence rule). Done: R0, and R1 server side (intake, account details, backup). Next: R2 (setup screen rewrite using `POST /api/import/intake`). Third-party register: `docs/third-party/LICENCES.md`.


## 29/10/2026, end of the R0 to R5, R12 pass

State: `audit_reports/PROGRESS-2026-10-29.md` (what is done, what needs the owner OK, what is open). Atomic steps for review: `audit_reports/ATOMIC-STEPS-INVENTORY.md`. Done and tested: R0, R1, R2 (not the quotes), R3, R4, R5 (pill; speech-to-text model not downloaded), R6 rules/cards, R12. Not started: R6 model, R7, R9, R10, R11. Installer 0.2.5 built with `--no-publish` and a 3-month tester licence.

How to test: core `pnpm --filter @financer/core test`; API `cd apps/api && npx vitest run` (needs the `financer-db-dev` container: `docker start financer-db-dev`; `TEST_DB=pglite` runs the desktop database); web unit `pnpm --filter @financer/web test`; browser `pnpm --filter @financer/web build` then `cd apps/web && npx playwright test <spec>` (each spec resets the database, so run them one by one: setup-statements, help-feedback, walkthroughs, voice-pill, licence-banner, app); Rust `cd apps/desktop/src-tauri && cargo test`.

Known open item: `home` and `insights` take about 450 ms on 40,000 transactions against a 400 ms guard (`apps/api/test/scale.test.ts`).

# Remaining work: atomic audit

Status as of 2026-10-24, after the accuracy round (PLAN-V2 section 11, PLAN-V3-ACCURACY.md).

Legend: **Done** (built and tested) · **Partly** (some of it built; the rest named) · **Open** (not started) ·
**Decision** (owner must choose) · **Expert** (needs CA, CFA or lawyer sign-off before building) · **Purchase** (needs spending) ·
**Unverified** (believed done, not checked this round).

## P0 safety net and proof

| Item | Status | Note |
|---|---|---|
| Licence prompt does not freeze the window (F7, P-167) | Done | Checks run on a background thread; tested on an installed build. |
| Tamper or unlicensed copy refused with a message | Done | Tested on installed build. |
| Fixed desktop port with fallback (P-108) | Done | |
| Consistent backup dump that restores (F6) | Done | Restore test covers old folder backups and new dumps. |
| Snapshot before every import commit | Done | Desktop engine hook, and the server commit path. |
| Erase removes backups (P-053/P-055/P-165) | Done | |
| Release script runs the test gate (F8) | Done | `release.mjs`. Not yet run end to end. |
| Proof tests: I-004, I-008, I-010, I-013, C-010 | Done | |
| Proof test: I-028 OFX double count | Unverified | Not checked this round. |
| Release-build licence and integrity dialogs, kept as a regression test (O27) | Partly | Checked by hand on an installed build; no kept automated test. |

## P1 import

| Item | Status | Note |
|---|---|---|
| Balance gate on the server; no "import anyway" (F3, F15, owner rule 7/8) | Done | `packages/core/src/import/gate.ts`; `POST /api/import/commit`; 6 API tests. |
| Per-batch period, opening and closing stored (migration 035) | Done | |
| Continuity across imports (gaps, overlaps, balance breaks) (A2) | Done | Endpoint and card on the Import page; 6 unit + 1 API test. |
| Dr/Cr flag column choosable on screen | Done | Import and Onboarding. Not clicked through in a browser. |
| Day/month swap warning, read day-first and shown back (owner 6, I-010) | Done | Warning, not blocking. |
| Blank-date rows: reported with the line named (I-013) | Partly | Core reports them; no on-screen repair options yet (owner 7 is not met). |
| 20,000-row cap: refused with a message, never silently truncated | Done | |
| First-sheet-only reading (I-004) | Unverified | |
| Password-protected PDF message | Unverified | |
| 8-page OCR cap (P-034) | Unverified | |
| Staged formats (QIF, OFX, Mint/YNAB/Actual, PDF text, scans) run the gate | Open | No per-row balances, so they can only be labelled unverified; commit does not call the gate yet. |
| Show every row for every format before commit (owner 8) | Partly | Plain CSV and Excel show all rows; staged formats show a summary. |
| Repair assistant: fix options per row, and repairs for a non-adding-up statement (owner 7/8) | Partly | The refusal names the line; no repair choices on screen. |
| Repair by proof, single-cause search (A1) | Open | Diagnoses exist in `analyze.ts`; the uniqueness search is not written. |
| Layout memory that re-proves itself (A3) | Open | |
| Mutation test suite for the gate (A8) | Open | Layout generator and damage tests cover the main cases. |
| Card sign handling (I-009) | Partly | Core tests; not checked on the staged path. |
| PDF wrapped rows | Unverified | |
| Amount parser: one implementation (I-056/I-057/I-058/P-112) | Unverified | |
| Balance view honours `opening_date` (M-004) | Partly | Sign by kind is done; the view itself is not verified. |
| Safe undo that spares manually edited rows | Partly | Undo deletes the batch's rows; edited rows are not protected. |
| Transfer pairing only after confirmation (O8) | Open | Matching currently runs on import. |
| Category by full path, kind from the file (O4, I-023, C-041) | Open | |
| Duplicate model: looser key, wider window, tombstones (O7, I-019 to I-022) | Open | |
| Format decision: cut or hide QIF, Mint/YNAB/Actual, settings CSVs (O9) | Decision | Default in force: hide, not delete (G2). |
| Trades CSV cash double count (M-102, I-034) | Open | |

## P2 categorisation

| Item | Status | Note |
|---|---|---|
| Category tree dedupe and merge tool (O1, C-001) | Partly | Merge service and tests exist; full dedupe of the built-in tree not verified. |
| Rule hygiene: one storage shape, whole-word default, drop regex (O2) | Partly | Migration 037 and its tests. "Also matches" preview and simpler editor not done. |
| Payee reader and merchant key (C-013, C-014) | Done | Includes UPI handle reading (A4). |
| One scored candidate pipeline (O3) | Partly | Import now calls `categoriseRows`; suggest, scan and the form chip not yet checked against it. |
| Learn on correction (C-030, C-032) | Partly | `learnChoice` exists; the apply-to-similar preview is not verified. |
| Lock only the fields the person changed (C-023, C-049) | Unverified | |
| Provenance shown (C-034, C-035) | Partly | "Guess" badge for the model. Learned and rule provenance display not verified. |
| Server sign check on category (C-052) | Done | |
| Rule shadow warnings and delete cascade | Done | Tests exist. |
| Household model (A5) and cadence (A6) | Done | Measured: low coverage on unseen dictionary merchants (4 of 342); value depends on real history. |
| Payee-grouped worklist ranked by rupees (O5) | Open | |
| Import review category step (C-053) | Unverified | |
| Measured target: share of rupees categorised right after one import and ten corrections | Open | No real-statement corpus yet. |
| Retailer and apparel coverage (westside, pantaloons, trends and similar) | Partly | Dictionary has many; see the coverage section below. |

## P3 insights

| Item | Status | Note |
|---|---|---|
| One definition of income, kept and spent (O10, N-021) | Done | `definitions.ts`. |
| One overdue query; one dismiss store (migration 032) | Partly | Store exists; full set of duplicate concepts not verified. |
| Collapse about 14 insight types to about 6 | Unverified | |
| Data-quality gate (N-018) fed by period data | Partly | `data-quality.ts` exists; not wired to the batch period from migration 035. |
| Foreign-currency "not counted" warning (M-044) | Unverified | |
| Indian statutory calendar (O11) | Expert | Built in `statutoryCalendar.ts`; needs CA sign-off. |
| Individual insight fixes (O12): SIP and principal/interest split, FX mismatch, outlier suggestion, projected balance, donut roll-up, reminder drift, thresholds as settings, FY summary | Partly | Several have tests; the rest are open. |
| Left to Spend, salary detection, assistant dates (N-111) | Partly | Assistant-period test exists. |

## P4 money core

| Item | Status | Note |
|---|---|---|
| Merge goals, pots and sinking funds into one model (O13) | Open | Needs migration 033. |
| Merge properties into accounts | Open | |
| Cut plan templates to three | Done | Life-stage, patient-compounder, all-seasons. |
| Goals earmarking and pace | Open | |
| FX missing-rate handling | Unverified | |
| Reconciliation adjustment visibility | Unverified | |
| Account currency lock (409 on change) | Done | |
| Plan from held mix, with tax and a range (M-131) | Open | Depends on the income definition (done). |
| Need-based life and health cover sizing (O13, M-132 to M-137) | Expert | Needs CA or CFA sign-off; not started. |
| Capital-gains classes (O13) | Expert | Needs CA sign-off; not started. |
| Net worth completeness, history, liquid vs locked, ISIN (O18) | Open | |
| Price age everywhere and manual-rate staleness (O19) | Open | Live prices stay on the roadmap. |
| Loans: tenure against EMI on rate change, planned vs actual, prepayment (O17) | Open | `loans.ts` exists. |
| Delete safety: undo for transactions, soft-delete documents (O16) | Open | |
| Average cost vs FIFO (O21) | Open | |

## P5 platform

| Item | Status | Note |
|---|---|---|
| Merges: Holdings into Investments, tags into categories, palette into search, six exports into one, two backup concepts, onboarding to three steps (O20) | Open | |
| Privacy: private accounts vs owner export, medical document visibility, identity numbers opt-in, encryption wording (O24) | Unverified | |
| Desktop password (owner 3) and remember-me (encrypted, device-bound) | Done | Credential Manager path not run on a real installed build. |
| Lockout decision on the desktop (P-004, P-006) | Decision | |
| Backup lists what it skipped (O25, P-051) | Done | |
| OS notifications for due bills (O23) | Open | |
| GST credit and debit notes, place of supply, GSTIN validation (O22) | Expert | Needs CA. |
| UX trims (O28): simple mode default, hide knobs, board fix | Open | |
| Brand logos legal check (O29) | Expert | Counsel. Logos are in the repo at `apps/web/public/banks/`; see the decision list. |
| Code-signing certificate for the release | Purchase | |
| Release safety test on a built app (O27) | Partly | |

## Cross-cutting

| Item | Status | Note |
|---|---|---|
| Full test gate green: core, API, web, desktop | Done | Core 434/434, API full run with the two spreadsheet expectations then fixed (re-ran that file only), web 43/43, desktop 8/8. |
| Rust `cargo test` for the desktop shell | Unverified | Not run this round. |
| Simulated-user runs repeated after this round | Open | |
| Installed-build test: remember-me with the real Credential Manager | Open | |
| Browser click-through of the new Import and Transactions UI | Open | Type-checked and API-tested only. |
| Key rotation: password-protected update key and a separate licence key; reissue licences | Open | Last step before the release (owner 4). |
| Major release | Open | Only after owner approval (owner 1). |

## Decisions the owner must make

1. **Public retailer and merchant data.** See the coverage section in the chat summary. No public government dataset of
   retailers with categories was found that is clearly licensed for redistribution. The working plan is a curated list of
   retailer-to-category mappings written by us, reviewed by counsel.
2. **Format cut or hide** (QIF, Mint/YNAB/Actual, settings CSVs). Default: hide.
3. **Desktop lockout** on a single-user computer.
4. **Shipped identifiers.** The update endpoint in `apps/desktop/src-tauri/tauri.conf.json` and the release script use the
   developer's GitHub account name. Confirm whether that is acceptable for customers or whether an organisation account
   should be used before the release.
5. **Brand logos.** Keep, or remove before release pending counsel (see section P5).
6. **Expert items:** statutory calendar, capital-gains classes, cover sizing, GST notes, plan wording. Each needs a named
   professional's sign-off before it is built or shown.

## Next steps, in order

1. Staged formats run the gate and show every row (P1).
2. Payee-grouped worklist and the import review category step (P2, O5).
3. Repair search (A1), then repair options on screen for blank-date rows and breaks.
4. Money core merges, which need migration 033 (P4, O13).
5. Platform merges and privacy items (P5).
6. Browser click-through, installed-build test, Rust tests, simulated-user rerun.
7. Key rotation, then the major release, both only with the owner's approval.

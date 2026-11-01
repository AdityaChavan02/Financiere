# Master status: what is left, how deep each thing is, what blocks it

Written 29/10/2026 from every planning document (PLAN-V2 to V6, REMAINING-WORK-AUDIT, ROBUSTNESS-AND-REMAINING, PLAN-COVERAGE, ATOMIC-STEPS-INVENTORY) checked against the code and the tests as they are now.

**Depth scale.** **Deep** = built, unit-tested, tested through the API and clicked through in a real browser, and the failure cases tried. **Medium** = built and tested in code (unit and API) but no browser run, or only the happy path. **Surface** = the code exists but is thin, unverified, or nothing in the product shows it. **None** = not started. **Blocked** = cannot be finished without something I do not have.

## 1. Phases from the plans

| Area | What the plan asked | State | Depth | What is missing |
|------|--------------------|-------|-------|-----------------|
| P0 safety net | Licence prompt off the main thread, tamper refusal, port fallback, consistent backup, snapshot before import, erase removes backups, release test gate | Built and run on an installed build | Deep for code (Rust 16, API, backup round trip); Medium for the installed build | Kept automated test of the licence dialogs on a release build; a clean-machine and an upgrade-over-old-data test of the installer |
| P1 import | Balance gate, continuity, repair by proof, every row shown, blank-date options, many files, other formats | Gate, continuity, repairs, row choices, multi-file intake, 16 real file shapes, setup with many statements | Deep (gate, shapes, setup: unit + API + browser) | Real files from banks other than ICICI and HDFC-shaped synthetic; real credit-card statements; PDF statements on real files; layout memory (A3); duplicate model with a looser key (O7); transfer pairing only after confirmation (O8); category by full path (O4); trades CSV cash double count |
| P2 categorisation | One pipeline, learn on correction, household model, worklist, provenance, more merchants | Pipeline, handles, model, worklist, "Guess" badge | Medium: measured only on generated lines (100% is optimistic by construction) | Apply-to-similar preview; the import review step for categories; accuracy measured on real labelled statements; merchant list (16 verified + 336 unreviewed of the thousands wanted) |
| P3 insights | One definition of income and spending, collapse insight types, data-quality gate | Definitions, dismiss store, calendar | Medium; the calendar needs a CA | Data-quality gate fed by batch periods; insight type collapse; individual insight fixes |
| P4 money core | Merge goals, pots and sinking funds; net worth completeness; price age; loans; delete safety; average cost | Templates cut to three, currency lock | **None** for most | Migration 033 and the merges; net worth history and liquid vs locked; loan tenure on rate change; **undo for deleted transactions and soft-delete of documents (nothing exists)**; average cost vs FIFO. Cover sizing and capital-gains classes need a CA or CFA |
| P5 platform | Merges (holdings into investments, exports, backups), privacy items, bill notifications, UX trims, GST | Desktop password, remember-me, backup lists what it skipped, licence in installer | Medium | **OS notifications for due bills (none)**; the merges; simple mode as default; GST notes need a CA |
| Release | Key rotation, public release | Installer builds, signs, bundles a licence | Deep for building | Key rotation (last step, needs you); code-signing certificate (purchase); GitHub account name in the updater URL (decision) |

## 2. PLAN-V6 steps

| Step | State | Depth | Left |
|------|-------|-------|------|
| R0 benchmark | Done | Deep | none |
| R1 intake and account details | Done; **the details were stored but shown nowhere. Fixed today: panel on the account's Statements dialog** | Deep (unit, API on two databases, browser) | none |
| R2 setup rewrite | Done; quotes done | Deep | Hindi and Marathi text (R11) |
| R3 help and feedback | Done | Deep | A place to send messages (decision R2-5): until then they wait on the computer |
| R4 walkthroughs | Engine and five guides | Deep (rules + browser) | Narration is text only until voices exist; the plan's checklist-to-guide replacement on the dashboard (the old checklist is still there) |
| R5 voice pill | English works end to end with a real local model | Deep for English; **Surface for the real app**: not tried inside the Windows window (microphone permission in WebView2) | Hindi and Marathi (see roadblocks); words appear after the pause, not while speaking; Silero pause detector not used |
| R6 action preview and intent | Cards with plain amounts, Accept/Skip/all, rule-based intent | Medium: the intent reader is a small set of phrases | The decision-model experiment (labelled phrases, held-out split, 98% bar): not started |
| R7 voices (speech out) | Not started | None | Models, listening tests with native speakers |
| R8 atomic-step inventory | First pass written | Surface: counts come from the tests, proposals not applied | Your ticks, then each change with a browser test |
| R9 recipes and automation | Not started | None | |
| R10 family and invitations | Roles and invitations exist | Medium | Invite link; a member's choice of what the head sees |
| R11 languages | Not started | None | Starts with Hindi and Marathi text; needs native review |
| R12 licence design | Done | Deep (Rust, script, API, browser) | Website and automatic issuing (later decision) |
| R13 release candidate | Installers 0.2.5 and 0.2.6 built with `--no-publish` | Medium | Clean-machine test; click-through inside the installed window |

## 3. Roadblocks (things I cannot get past alone)

1. **Hindi and Marathi speech.** No recordings, no Hindi or Marathi voice on this machine, and the Indian-language model named in the plan is not in the standard runtime's releases. Need: recordings of native speakers saying the phrase list, or permission to convert and test a model.
2. **Statements from other banks.** Only ICICI files are real; every other bank is a synthetic layout. Need anonymised statements (savings and a credit card) from HDFC, SBI, Axis, Kotak and others.
3. **Clean-machine and upgrade tests** of the installer need another Windows machine or a virtual machine. I will not install on your PC without your go-ahead.
4. **Experts:** statutory calendar, capital-gains classes, cover sizing, GST notes: a CA or CFA must sign off before they are built or shown.
5. **Purchases and decisions:** code-signing certificate; the GitHub account name in the updater URL; brand logos (counsel); lockout rule on the desktop; where feedback goes.
6. **The Chrome extension was not connected**, so I clicked through the product with a real Edge browser that I drove with Playwright instead (screenshots reviewed by me).
7. **Performance guard:** `home` and `insights` take about 450 ms on 40,000 transactions against a 400 ms guard. A real fix means pre-computing the analytics view.
8. **Windows-only paths:** the Windows Credential Manager path for remember-me has only the unit test, not an installed run.

## 4. Ideas that were planned and not executed

Layout memory that re-proves itself (A3); mutation tests for the gate (A8); duplicate tombstones; apply-to-similar preview; payee worklist inside the import review; simple mode as default; board fix; OS due-bill notifications; one amount reader (three exist: `parseMoneyToken`, `parseAmountCell`, `parseAmountText`); merging the six exports and the two backup concepts; recipes by voice; family head model; per-language voices; live words while speaking (streaming recogniser); Silero pause detector.

## 5. What the click-through found today

A real browser signed up, imported a statement through the new setup, visited all 23 screens, opened every main dialog, used search, the palette, Help, the voice pill and Warren, and checked a phone-sized screen. Screens rendered and no screen showed an error. It found: refused requests in the console on first visit and sign-out (data asked for before anyone was signed in) and a 404 for a desktop-only address in the browser; the tour offer taking too much of a phone screen; and the bank details never being shown. All fixed today.

## 6. Fixed and added after this audit (same day)

| What | Why it mattered | How it was checked |
|------|-----------------|--------------------|
| One reader for money amounts | Two readers disagreed: "1 234,50" was read as 1,23,450.00 (100 times too much), "1e3" became 13, "1,234.567" a huge number, "450 Dr" became 4,500, and "1.234" was guessed. Now one rule, grouping is validated, an unambiguous decimal comma is understood, anything that could be read two ways is refused | 37-case table both readers must pass; all 531 core tests; parsing benchmark; import tests |
| Undo for deleted transactions | Delete was permanent. Now the rows, tags, splits and both legs of a transfer are kept 30 days and put back from an Undo button; a transaction with a file attached says it cannot be put back | 8 API tests (also on the desktop database), 1 browser test |
| Bank-printed details shown on the account | Captured and encrypted but shown nowhere | Browser test: masked, then shown on request |
| First load noise | Refused requests and a 404 in the console on every first visit | Real-browser click-through: 15 issues down to 3 (the browser logging "who am I?" as refused when nobody is signed in) |
| Tour offer on phones | Covered about a third of a phone screen | Screenshot at 390 px |

Still not done from section 1: document soft-delete (files are still removed for good); OS notifications for due bills; the money-core merges (migration 033); layout memory; duplicate model; transfer pairing after confirmation; category by full path; the decision model, voices, recipes, family invites and languages; everything in section 3.

## Update 30/10/2026 (what changed and what is measured)

Decisions: option B for model downloads at setup, with consent and SHA-256 per file; development downloads and the repo and models folder on D: (`docs/DECISIONS-LOG.md`).

Done and tested:
- Speech out (D1): own English and Hindi text-to-sound, Kokoro round trip measured (English 0%, Hindi 4.7% word errors on 12 sentences each), tap to stop, "Speak replies" off by default. `audit_reports/TTS-KOKORO.md`.
- Voices for 13 languages (D2): vits_rasa_13 exported to ONNX; export matches PyTorch across four lengths; Marathi 2.5% word errors. Not shipped. `audit_reports/TTS-VITS-RASA.md`.
- Intent data (B2): Hindi and Marathi batch 1 (510 phrasings each, separate exams of 425 and 425, no overlap). Native review sheets written, not yet ticked. Hinglish not started.
- Intent gate (A5): `tools/intent/gate.mjs`, planted-regression tests. Not yet in the release check.
- Exams (A2): gold3 written after gold2 was used; the guard covers all three; `docs/DATA-QUALITY.md` has the rule.
- Intent accuracy (A1), measured on the fast run of the current model: gold 93.3% raw; gold2 94.1% (now biased); gold3 86.4% raw, 91.8% right on answered, 0 of 41 out-of-scope acted on. **The 95% target is not met.**
- Safety (A6c): 100 manipulative or out-of-scope requests; none changes money or data.
- Licence scan (I2): reads shipped and built engine copies; the stale sherpa copies were deleted with approval; 905 packages clean.
- Screen strings (F1): `tools/i18n-extract.mjs` fails on an unregistered string; 1194 registered; per-language coverage reported.
- Model packs (option B): download with consent and SHA-256; 12 tests; the encoder and English speech packs have verified hashes.
- Docker: the stack builds and runs; web 200, API health ok, model-pack list served.

Open (measured, not done):
- E2: home 649 ms and insights 486 ms against a 400 ms budget. Cause: the analytics view re-reads every transaction and refund link on each query.
- A1: 95% raw accuracy not met (see above). Next: more phrasings for weak intents, then the GPU fine-tune.
- Hinglish intent data; per-language slot lists and per-language gates.
- Speech: first audio about 1 s per sentence (target 400 ms); Indian-language speech pack not published (owner decision on hosting).
- Owner and lawyer items: `audit_reports/LAWYER-PACK.md`, native reviews, consent for recordings.

## Update 30/10/2026 (evening): E2 speed, and what the shared branch looks like now

Two commits on `accuracy-import-gate` answer E2. `9e341a7` (another session) adds the stored rollup (migration 044) with credits and debits kept apart. `9e13e56` (this session) fixes the brand lookup that the insights rules run for every payment.

Measured on the same 40,000-row household, seven requests each, median wall time, machine about 45% loaded by other apps:
- `/api/home` 489 ms before the change, 427 ms with the rollup only, 79 ms with the brand lookup fixed too.
- `/api/insights` 533 ms before, 470 ms with the rollup only, 56 ms with both.
- The full JSON of `/api/home`, `/api/insights`, `/api/budgets?month=2026-10` and `/api/categories` is identical before and after (no difference).
- Where the time went (CPU profile): `findMerchant` in `packages/core` scanned every spelling in the merchant dictionary for every payment the insights rules looked at, about 1.1 s of CPU across the profiled requests. The rollup removed the full-history view scans, but not this.

Tests:
- `scale.test.ts`: 4 of 4 pass in both full API runs below.
- `packages/core`: 532 pass in 34 files, including a new check that the indexed brand lookup and the whole-table reference scan agree on 2,000 generated narrations.
- `tools/intent/exam-guard.mjs` passes; `tools/licences/scan.mjs`: 905 packages, all fine.
- Full API suite, run 1 (621 tests): 620 pass; `insights-income` "still warns once..." failed once. It passed on three reruns and in a six-file group run. Run 1 overlapped with another session's activity on the same test database.
- Full API suite, run 2: 620 pass; `i18n-extract` "every string registered" failed because a commit landed mid-run (`6c92424`). It passes when run alone.
- No single clean full run yet. The suite should be run once more when no other session is using the test database.

Shared-tree note: while this work ran, another session committed E2 and E4/F3 onto the same branch and edited the same rollup files. Its design replaced the one written here, and only its version is in the repository. The consistency test in the repository is its version. This session's own version of that test was run against three broken copies of the migration (refund-link, transaction-edit and settings marks removed); each one failed the test. The repository's version has not been put through those copies.

Still open after E2: no separate rebuild command (a whole-household mark refills everything); `findMerchantByHandle` still scans the merchant list on each call (not measured as a cost); K2 `cargo test` for the desktop crate not yet run in this session.
## Update 30/10/2026 (late afternoon): a clean full run, and E4, F3, D4 and K2

Clean full API run: 621 of 621 tests pass in 81 files (718 s), on its own database (`financer_scale`) so no other session could touch it, with the rollup that keeps credits and debits in separate rows. The rollup, home and worked-example tests also pass on the desktop's PGlite (19 of 19). An earlier run of mine failed four tests for one real reason: the rollup added a day's credits and debits for the same account and category into one line, so uncategorised income and spending came out 1,000 short in the CA worked example. The consistency test now compares credits and debits separately and would have caught it.

Measured on the scale household (40,000 rows, single call after warm-up): home 130 ms, insights 70 ms, categories 34 ms, search 37 ms; budgets 400, 400, 200, 80.

Done and tested since the last update:
- E4 consent screen: Settings, Shortcuts, "Language and speech files". Size, source and licence are named; nothing is fetched until "Yes, download"; "Not now" sends no install request (browser-tested). The pack list now carries its source host.
- F3: a language selector in the header of the sign-in, register, join and reset screens (each language in its own script), and the choice is saved on the person's profile so it follows them to another device (browser-tested across two devices). Two existing language tests were repaired (the sidebar is now found by landmark role; the right-to-left check waits for the language words to load).
- D4: a card waiting for a tap is read out as a question when Speak replies is on ("Record 450 rupees spent at Coffee. Accept?"), English only until the Hindi wording is reviewed.
- K2: `pnpm gate:release` runs the licence scan and the intent gate. The intent gate could never pass on this machine (it split `C:\Program Files\nodejs\node.exe` at the space); fixed.
- Totals: web 128, core 532, desktop 14, `cargo test` 16, language spec 5, model-packs spec 2, voice-pill spec 9 (2 skip by design, they need a recorded voice).

Working with two sessions on one tree: the dev Postgres on port 55433 has the default `financer` database, which another session's test runs reset (`DROP SCHEMA public CASCADE`), and one run of mine deadlocked with it. Use a separate database per session (`financer_scale` and `financer_dbg` exist) by setting `DATABASE_URL` for the test command.

Open: the first-run step that offers the model packs after setup; Warren's replies in other languages (templates need native review); the Hindi spoken confirmation; the model install route needs no sign-in (CSRF header and consent only: fine on a local install, tighten before hosted use); no separate rebuild command for the rollup.

## Update 30/10/2026 (night): A1 on a fresh exam, Hinglish batch 2

- A1: a new English exam (gold4, 544 sentences) was written before any run, then the shipped head was retrained. Measured: 97.4% raw, 99.2% right on the 92% it answers, 0 of 40 out of scope acted on. The older fresh exam gold3 gives 93.2%. So the 95% target is met on gold4 but not on gold3, and the margin is inside sampling noise (about 1.3 points); not claimed as robust. Details and the table: docs/DATA-QUALITY.md.
- Hinglish: batch 2 and a second exam written. Exam 1 67.3% raw, exam 2 88.0% raw (written in the same hand as the training, optimistic). Gate not met; Hinglish stays off pending native review and a third exam.
- Tests: the two stand-in-encoder tests in intent-model.test.ts needed fixture sentences the word reader agrees with (no assertion loosened). Intent and agent tests 59 of 59, intent gate checks pass. Full API run on its own database (financer_a1): 626 of 626 in 82 files (765 s).
- Own test database for this session: financer_a1 (created; nothing dropped elsewhere).

## Update 30/10/2026 (night, G series): G-P0 and the first part of G-P1b

Done and tested:
- I-028 (OFX double count) was real, not just derived from the SQL: a new account made from an OFX statement with a closing balance of 10,000.00 and 1,501.00 of movement showed 11,501.00. The opening balance is now the statement's closing balance minus the file's own movement up to the statement date (`import-service.ts`); the account shows 10,000.00. Test in `formats-backup.test.ts` failed before the change and passes after.
- One money reader: the assistant's "add 450 for coffee" read its amount with a float (`Math.round(x * 100)`), a second reader. It now uses `parseMinor`, so an amount the reader refuses ("1,2,3") is not turned into money. `one-money-reader.test.ts` also fails if any server or core code (outside tests, seed data and the spreadsheet-cell formatter) multiplies a float by 100 into minor units.
- Trades CSV cash: checked, no bug. A purchase of 10 units at 3,500 with a 25 fee on a 50,000.00 account leaves it worth 49,975.00 (the cash goes out, the holding comes in). Test added; it also undoes its import.
- Full API run on its own database: 630 of 630 in 83 files (759 s).
- G-P0: `cargo test` 16 of 16 again. Clean-machine and upgrade test plan: `docs/CLEAN-MACHINE-TEST.md`, with a read-only check script `apps/desktop/scripts/clean-machine-check.ps1` (syntax-checked, not run; it needs an installed build).

Not done in G-P0 (and why): the release-build test of the licence and integrity dialogs and `release.mjs` end to end both need a built installer, which stays unbuilt until the owner says so. The clean-machine run needs a second Windows machine (owner item J3).

Still open in G-P1b: layout memory that re-proves itself, mutation tests for the gate, a looser duplicate key with tombstones, transfer pairing only after confirmation, category by full path, blank-date repair options on screen, first-sheet-only reading, password-protected PDF message, 8-page OCR cap, PDF wrapped rows, card sign handling on the staged path, safe undo that spares edited rows, and the browser click-throughs. G-P1a waits for the owner's other-bank statements. G-P2 to G-P5 not started; several need a CA or CFA (G-P3, G-P4) or the owner's decisions.

## Update 30/10/2026 (night, G-P1b second batch)

Fixed, each with a test that fails without the change:
- Category paths on import: "Job:Gear" was filed under an existing "Hobby:Gear" because categories were found by last name only. They are now found by their place in the tree (a bare name still finds an existing category anywhere).
- Undo of an import threw away rows the person had corrected since. It now keeps those rows and says how many (`removed`, `kept`; the Import screen shows both).
- A password-protected PDF said "could not be read"; it now says it is password-protected and what to do (fixture `test/fixtures/locked-statement.pdf`).
- Scan page: a PDF with more than 8 pages was cut silently; it now says "the file has N pages and only the first 8 were read".

Checked, already handled (no change): other sheets of a workbook (the reader picks the best sheet and says which others it passed over, `spreadsheet.ts`); password-protected spreadsheets (message exists); card sign handling and Dr/Cr styles (the generated parsing benchmark covers card statements with and without the account-kind hint); blank and unreadable dates (issue with four on-screen choices in `RowIssues.tsx`, core-tested); wrapped narrations (continuation rule in `importing.ts`).

Decision for the owner: automatic transfer pairing (at import and nightly) writes a **pending** proposal that is already kept out of spending and can be confirmed or rejected (a rejection is remembered). O8 asks for pairing "only after the person confirms"; making a pending pair count as spending until confirmed would double count. Left as is until you say otherwise.

Still open in G-P1b: layout memory, mutation tests for the gate, tombstones with a wider duplicate window, PDF wrapped-row browser proof, and the browser click-throughs (Import, Transactions, Dr/Cr choice).

## Update 30/10/2026 (night, third batch)

- A6.2: the shipped decision-model file is 1.67 MB (was 3.27 MB). Word-reader weights below 0.12 are dropped and the rest rounded to one place; the same exams give the same numbers (gold4 97.4% raw, gold3 93.2%, gold 94.8%, Hinglish 67.5% and 88.0%; none acted on 0 of 40 on gold4). `PRUNE` and `PRUNE_DEC` in `train.mjs` set it.
- A6.1: already true: a confident model reading of a write intent replaces a read reading from the old rules (`local-intent.ts`).
- G-P4 document soft-delete: migration 045 `document_trash`. Deleting a document removes the row at once and keeps its encrypted file for 30 days; Undo (message after delete) puts it back byte for byte; links to a person, property or account that no longer exists are dropped on the way back; the next delete clears expired ones; household erasure covers the trash. `document-trash.test.ts`; the old test that expected the file to vanish at once now states the 30-day rule.
- G-P2 provenance: a category set by a rule says "by a rule", one the person chose says "you chose" (with a tooltip on what that protects).
- G-P4 price age: Investments says how many days old a price is when it is over 7 days. Unit-tested helper `daysOld`.
- H-R10: tests now cover a revoked invitation and an expired one (both refused).
- Full API run before the document and head changes: 634 of 635; the one failure was the old document test, now rewritten.

## Update 30/10/2026 (night, fourth batch)

- G-P1b tombstones: a transaction deleted from a file-imported row remembers its file key (migration 046 `transaction_tombstones`); importing the same statement again leaves it out and says "N you deleted earlier were left out" (both import paths); undoing the delete forgets the key. Test in `import-fixes.test.ts` (delete, re-import, undo, re-import).
- G-P1b mutation tests for the gate: `gate.mutation.test.ts` changes a verified statement one way (an amount off by a paisa, a flipped sign, a slipped decimal, a printed balance off, a missing row, a repeated row, two neighbours swapped, money in and out swapped) at every row of 20 seeded statements; the gate must never call any of them verified. With the chain checks switched off on purpose, the tests fail, so they do catch a weakened gate.
- E2.1: `POST /api/analytics/rebuild` refills a household's rollup; tested on a deliberately damaged rollup.
- E4.2: the model-pack routes need a signed-in writer (they did not).
- I2: the licence scan now also reads every in-product, in-code and training-data row of the licence register (models, fonts, datasets, code): 921 items, all allowed. `docs/third-party/SCAN-2026-10-30.md`.
- The new import tests are in `import-fixes.test.ts` because the staging route allows 20 uploads a minute per client.

## Update 30/10/2026 (night, fifth batch)

- Full API run on its own database: 639 of 639 in 85 files (611 s), with migrations 045 and 046, the slimmer decision-model file and the new tests.
- F2: Hindi and Marathi screen text is complete (all 1,211 strings; 28 each were missing, hand-translated and not yet reviewed). `tools/i18n-review.mjs` writes a review sheet per language (`audit_reports/UI-REVIEW-hi.md`, `UI-REVIEW-mr.md`); `REVIEWED_LANGUAGES` in `i18n.ts` is empty until a native speaker signs a sheet, and the picker says "draft translation" for every language not in it.

## Update 30/10/2026 (night, sixth batch)

- Browser pass, one spec at a time on its own database: delete-undo, language, help-feedback, walkthroughs, setup-statements, licence-banner, model-packs, design, scan-plan, app: all pass (the earlier mass failures came from a filter that matched every spec at once). Fixed on the way: guide note text under 12px, language-button contrast on the github theme, and a stale plan spec that expected seven templates and a removed one by name.
- Decision model: gold5 (hardest voice) written first, batch 9 (indirect phrasings) trained; gold5 91.5% raw at bar 0.6, gold4 97.4%, gold3 93.4%; trainer bar floor 0.6 so out-of-scope stays at zero. `docs/DATA-QUALITY.md` has the table.
- Screens: guides card replaces the old checklist (H-R4); board cards say when their amount was copied (P-092); plurals and named parameters in the translator (F1.2); data-quality note on home and insights.
- Recipes (H-R9) and loans (rate change keeps payment, prepayments) are in; see the fourth and fifth batches.
- `docs/OWNER-DECISIONS.md` lists every decision, download and approval only the owner can give.

## Update 30/10/2026 (night, seventh batch)

- C4 step 4 for Hindi and Hinglish: spoken amounts become digits. `apps/api/src/agent/numbers-hi.ts` knows the irregular words 1 to 99 (Devanagari and Roman spellings), सौ/हज़ार/लाख/करोड़, डेढ़, ढाई, सवा and साढ़े. "चार सौ पचास" and "char sau pachas" are 450, "एक लाख बीस हज़ार" is 120000, "साढ़े तीन सौ" is 350. A run counts as an amount only with a scale word or a rupee word after it ("दो चाय" is never money), a word it does not know makes the run "not a number", and Devanagari digits are read. It goes through the same amount reader (`extractAmount`, then `parseMinor`) as everything else; the one-money-reader guard still passes. Tests: `numbers-hi.test.ts` (6). Marathi number words and an amount-exact measurement on recorded speech are still open.
- E3: API latency measured on the demo household (`docs/audits/PERFORMANCE-AND-LOCAL-FIRST.md`): every endpoint under 61 ms at the median.
- A private benchmark API I started on port 3341 (its own database `financer_a1`) is still running: stopping it was refused by the permission check, so it needs your word or a restart of the computer.
- Disclosure: my first attempt to seed the demo household went to port 3200 (the seed script's default) before my own server was up, and the Docker stack answered there, so a fictitious demo household ("Rao family (demo)") may now exist in that Docker stack. It holds only invented data. I have not touched it further.

## Update 30/10/2026 (night, eighth batch): the installer step (E1)

- The release script's test gate passed on this tree: core 548, web 139, desktop 14, api `src` 21 (then the API suite 639 earlier, specs one at a time).
- **Found and fixed:** the engine build failed. esbuild tried to bundle `onnxruntime-node` (native binaries) and an optional S3 reader inside `unzipper`. `build-engine.mjs` now keeps both external and copies `onnxruntime-node` whole. The rebuilt engine is 6.6 MB of code, 248 MB of models, 115 MB of packages, 103 MB `node.exe`, 219 MB of screens.
- **Packaged-engine smoke test (its own node.exe, a throw-away data folder):** it starts (17 s on a fresh data folder, this loaded machine), serves the screens, registers a household, "open the bills page" opens Bills (first call 2.6 s while the decision model loads), a Hinglish question is answered in 0.25 s, English speech (Moonshine tiny) is available, the four model packs are listed (the decision-model and English speech packs are present). The engine stops by itself when its input closes.
- **Installer not built.** A second run of the release script stopped at "permission denied" removing `src-tauri/resources/engine`: a first smoke test I started without the "stop when input closes" setting is still running from that folder (PID 46328, with its parent script PID 47860), and a private benchmark API from earlier is still running on port 3341 (PID 49856). The permission check refused to let me stop them; stopping processes needs your word. Once they are stopped, one command builds the installer: `node scripts/release.mjs 0.2.8 <key> "Local test build" --no-publish --license=<licence folder>` in `apps/desktop` (the version files are back at 0.2.7 until it runs).

## Update 31/10/2026: the software list, ranks 1 to 6

Done in one run, each with a test (checked: API 680 of 682 in the full run, then the 2 re-run alone and passing; core 562; web 141):

- **G-P1b import.** Layout memory that re-proves itself (migration 048): a verified commit stores the column match under the statement's headings; the next statement with the same headings starts from it only if its rows do not contradict their own balances, and the screen says which was used. The category step inside the review: payees grouped, change one and every row of it follows, remembered for the next import (`/api/import/category-preview`, `categoryChoices` on commit).
- **G-P2.** One scored categoriser (a sure household model beats a generic word like "restaurant", never a brand); eight more brands in the merchant list.
- **G-P3.** Loan interest against principal from each loan's schedule; money put into investments named once as kept; currency transfers whose own rate is off (setting `insightFxMismatchPct`, default 3%); the lowest bank-and-cash point ahead with a warning when it goes negative.
- **G-P4.** ISIN with check digit, duplicate guard and trades-file matching; net-worth history (migration 049, one snapshot per person per day, recorded nightly and when viewed, never reconstructed); the plan from the mix actually held, with a range and the person's own tax estimate (0 shows before tax); reconciliation adjustments named in the valuation list and the confirmation.
- **Rank 4.** A6(d): the word reader's language gate follows the scripts it was trained on, and keeps combining marks so Indic words stay whole. Marathi spoken amounts (`numbers-mr.ts`, same engine as Hindi). The gold6 exam and batch 10 (see below).
- **Rank 5.** Recipe step builder from each action's own input schema (replaces the JSON box). "Who can see my accounts" card in Settings (who can see each account, whether the head can, what is shared with you, recent sharing changes). Locale files were already loaded on demand.
- **Rank 6.** Browser timings (`tools/bench-browser.mjs`, 10 screens, click to no skeleton, Docker site at 3200): median of medians 22 ms, slowest median 45 ms (plan), slowest single click 167 ms. The translation input builder covers every frame set and keeps all five English exams out. Simple mode stays off by default, with a switch in Settings and a checkbox in first-run setup.

**Decision model, honest numbers (bar 0.6, aggregate only).** gold6 (written first, frozen, 360 sentences): shipped head before batch 10 scored **94.4% raw**, acting on 83.6% with 98.3% right, none acted on 0 of 24: that is the one unbiased number. Batch 10 (indirect phrasings) was then written after gold6's totals were known (not its misses), so gold6 is not unbiased after it. New head: gold6 95.6% (answers 93%, 98.2% right), gold5 93.6% (was 91.5), gold4 97.6% (was 97.4), gold3 93.8% (was 93.4), gold 95.5%, gold2 94.7%; Hinglish 67.8% and 88.2% (was 68 and 88: unchanged, still off). Out-of-scope sentences acted on: 0 on every English exam. The 95% target is met on gold, gold4 and gold6 and not on gold2, gold3 or gold5, so it is not robustly met.

**Not done in this run.** The six merges and migration 033 (a data-shape change for every household: wait until after the testing pass). OS notifications (Rust crate download). Translating the other 12 languages' missing screen strings (needs a Python venv download; they stay marked draft). C1 to C6 and D1 to D3 (model and dataset downloads). The installer: still blocked by my three leftover test processes.

## Update 31/10/2026 (second run): translations and reminders

- **B9 done.** The Python environment (`venv-gpu`, outside the repo, on D:) was rebuilt with torch 2.11 (CUDA), transformers 4.46.3 and IndicTransToolkit 1.1.1 (MIT). The 131 screen strings the other 12 languages lacked were machine-translated with IndicTrans2 on the GPU, placeholders hidden as numbers and put back, anything that lost one dropped. Two passes (greedy, then beam 4): each language now has all but 4 to 8 strings (the rest show in English), `tools/i18n-merge-translated.mjs`. These are machine translations, unreviewed: the picker still marks the languages draft until a native speaker signs off (`audit_reports/UI-REVIEW-<code>.md` via `tools/i18n-review.mjs`).
- **D8 done a different way.** Bill reminders use the computer's own notification through the browser API (opt-in switch in Settings, one a day, a count only, while the app is open), so no Rust crate had to be downloaded. A reminder with the app closed would need the desktop shell and is not built. Not yet seen on the installed app (needs the installer).
- The three leftover test processes were stopped with your yes.

## 31/10/2026, evening: testing pass, lockout, goals pace, tax estimate, cover sizing, three merges

**Tests on the final tree (own database for each run).** Core 571/571. Web unit 144/144. Full API suite 685/686: the one miss was
the screen-text registry, missing one tab label; after registering it the file passes alone (3/3), and nothing else changed
the API since. Browser specs, one at a time on Edge: app 29, design 4, hindi-screens 3, walkthroughs 5, setup-statements 4,
language 5, scan-plan 8, delete-undo 2, help-feedback 4, licence-banner 5, model-packs 2, voice-pill 9 (2 skipped), ocr-photo 5:
**76 passed, 2 skipped, 0 failed**. `tsc` clean in api and web. Design audit ran with no failure.

**Built.**
- Sign-in wait (D7, the owner's recommended rule): from the fifth wrong password in a row for one email, 30 s, doubling to 15 minutes; a right
  password restarts the count; nothing is ever wiped. Applies to servers too (a stranger can make a known email wait; that is the cost).
- Goals: goals on one account share its recent saving, and goals that claim "whatever is left" share it equally, so no rupee is judged twice.
- Tax estimate on Investments, Sales and gains (`capitalGains.ts`): switched off until the household turns on `showTaxEstimates`; rupees only; states its date.
- Statutory calendar: TDS deposit and return rows; advance-tax shares.
- Life cover sized from income, loans and what is already held; nobody depending on the income means loans only.
- Merges done: command palette into the search bar (same keys, actions typed or listed); exports gathered in Settings, Export (Reports and
  Privacy now link there); the JSON "full backup" button removed so the sealed backup is the one backup; Holdings is a tab of Investments (its route and search link still work).
- Screen text: 28 new strings; Hindi and Marathi written, the other 12 machine-translated (4 to 9 strings per language remain English).
- Professional-style reviews: `audit_reports/PROFESSIONAL-REVIEWS-2026-10-31.md`. These are Claude's desk reviews, **not licensed sign-offs**.

**Not done, and why.** Onboarding to three steps: the screens are a two-pane layout per step, so merging them is a layout decision, not a move.
Migration 033 and properties into accounts, tags into categories, goals/pots/sinking funds into one model: data-shape changes best made
from a green baseline and with a design chosen first. Voice-made recipes (D6): needs a new intent, new phrasings, a new exam and a retrain, and the
frozen exams must not be touched. The multi-GB speech and voice downloads (B2 to B6) and their evaluations: days of compute; nothing was fetched. Hinglish: unchanged (67.8% / 88.2%).
Deleting the old installer, `hf-token.txt` and old output: left alone, they are deletions.

## 1/11/2026: downloads, the voice pill, text style, shell fixes

**Why the downloads failed in Docker.** The container had no models folder set (`SPEECH_MODELS_DIR` was empty), so the app tried to write the
files into its own read-only program folder. It now writes to `/data/models` on the data volume. The card also shows the real reason when a
download fails, and a server with no models folder refuses instead of writing to a stray place.

**Built.**
- Language and speech files download by themselves (household setting `autoDownloadModels`, on by default, with a switch on the card). Speech and the
  decision model start working when the download ends, with no restart. The "Reply voices" pack is now published (Kokoro voices plus the pronunciation list, about 100 MB, hashes
  checked against the source).
- The voice pill: one pill, centred in the main area, with a mic, the box the words appear in as they are spoken, "+" to add a file, and send. Ctrl+Space opens it and
  starts listening at once. The waveform is small and smooth. It sits in Warren's panel too, and the Warren page has no message box of its own: all three show one shared conversation.
  Warren's steps show as they happen (the server streams them). Answers are read aloud sentence by sentence, with this computer's own voice by default (instant, local voices only);
  the natural Kokoro voice is a choice in Settings.
- Text size (85 to 200%), style, weight and font files of the person's own, kept per person on the device (the files stay in the browser's own database).
- The left menu cannot collapse. "Setup" left the menu only if the wizard had saved the exact word "complete", which it never did (it saves a JSON object); fixed. The first-steps card now offers only what is still to do.
  The top-bar Warren button is highlighted with rounded corners when the panel is open.
- ICICI statement: a line that holds only dates (the bank's "as on" line) was reported as "Missing amount"; it is now treated as page furniture. A payment with a description and no amount is still reported.

**Measured with the real models (throw-away server, real download, 31/10/2026).** Downloads: 350 MB in 225 s. English speech: 3.5 s of audio read in 220 to 275 ms; words first appear 350 ms after speaking starts; the
slowest live reading 195 ms. **Natural voice (Kokoro): about 9 s for one sentence on this computer and it holds the server up while it works (documented earlier as about 2x slower than real time).**
That is why this computer's own voice is the default. Fixing it properly means running the voice in a worker thread: not done.

**Tests.** Core 572/572. Web unit 146/146. API: full run 686/687 (the one miss was a new test written while the run was in progress; it passes alone, 14/14 in its file); type checks clean.
Browser specs one at a time on Edge: app 29, warren-pill 6 (new), voice-pill 11 (with the real models and a real recording), help-feedback 4, model-packs 2, design 4, language 5, hindi-screens 3,
walkthroughs 5, setup-statements 4, scan-plan 8, delete-undo 2, licence-banner 5, ocr-photo 5: all passed.

**Not done.** Indian-language speech (IndicConformer) is still not published anywhere, so it still says "Not available yet". The natural voice should move to a worker thread. The 12 machine-translated languages
lack the new strings (Hindi and Marathi were written by hand).

### 1/11/2026, later: why speech said "not on this computer" in Docker, and the voice on its own thread

- **Speech could not load in the Docker image.** The speech runtime imports a library called `sharp`, which this project replaces with an empty stand-in (`packages/sharp-stub`) so its
  LGPL image library is never shipped. The Docker build never copied the stand-in, and the final image did not have the folder the package's link points to, so the import failed and
  the API reported "no speech model is installed" although the files were there. Both are fixed in `deploy/Dockerfile`. Checked inside the running container: the speech model loads in 5 s and
  reads the test recording ("Add 450 rupees for coffee.") in about 450 ms.
- **The natural voice (Kokoro) runs in its own worker thread** (`apps/api/src/tts/kokoro-worker.ts`, started by `kokoro-thread.ts`; the build ships it as `dist/tts/kokoro-worker.js`).
  Before, one spoken sentence held up every other request for about 9 s; now the slowest other request while it speaks is 37 to 56 ms (measured on the built bundle and from source),
  and a test (`tts-speak.test.ts`) keeps it that way. If a thread cannot start, the voice falls back to the old in-process path. A sentence still takes seconds to make on a computer without a graphics card;
  that is the model's speed, so this computer's own voice stays the default.
- The pill: the mic button shows a stop square while listening, and the pill has a soft backdrop so the status line is readable over page content.

### 1/11/2026, later still: auto-categorisation audited and completed

Full write-up: `audit_reports/AUTO-CATEGORISATION-AUDIT-2026-11-01.md` (every entry point, before and after, and what is not built yet).

- Choosing a category for one payment now puts the household's other payments to the same payee there too, in one step with an Undo
  (marked "same payee"; anything the person chose is never moved). Done for the edit form, the list, ticked rows, the "Needs a category"
  worklist, "confirm this suggestion", and Warren/voice ("move that to ..."). A switch in Settings (Money rules) turns it off.
- Your screenshot case is a test: three UPI lines and a card-machine line for one person, plus a plain line that arrives later, all follow one choice.
- A UPI payee and the same name on a card or plain line are now one payee (`merchantKeyVariants`, `sameMerchant` in core).
- Adding a payment by hand, by Warren or by voice with no category now runs the full categoriser (before: only the household's rules). Choosing a
  category while adding is learned. Editing a payee or memo looks again. Scan suggestions, the worklist suggestions and the import
  review all use the same categoriser. New "Categorise the rest" button for payments already in the books and still blank.
- Found and fixed: the household history model read the whole bank line, so it learned bank codes (`HDFC0000001`, `@YBL`) and guessed for strangers. It reads the payee's name only now.
- Found and fixed: with downloads on by default, the page could start from a saved copy of the settings and start downloading before the switch was read. It waits for current settings.
- Six older tests assumed a payment added by hand stays blank; they now use payees nothing knows, or clear the category on purpose. One more
  (a lower insight threshold) was failing only because today is the 1st of the month; its history now sits on the 1st.

**Tests on this code.** Core 574/574. Web unit 146/146. Full API 695/695 (94 files). Browser specs one at a time on Edge, 95 passed, 0 failed:
app 29, voice-pill 11 (real models, real recording), warren-pill 6, scan-plan 8, design 4, language 5, ocr-photo 5, licence-banner 5,
walkthroughs 5, help-feedback 4, setup-statements 4, hindi-screens 3, category-carry 2 (new), delete-undo 2, model-packs 2.

**1/11/2026, translations.** The 12 machine-translated languages (as, bn, gu, kn, kok, ml, ne, or, pa, ta, te, ur) each gained 24 or 25 of the screen strings added in the last two days
(IndicTrans2, local GPU, no placeholder lost). 4 to 8 strings per language are still English (the translator returned the English or the wrong script, mostly one-word labels such as "Style" and "Weight"). All 14
non-English languages are still marked draft until a native speaker reviews them. `translate.py`'s speed-up (committed 28d8d3e) made this run take about 3 minutes.

## 1/11/2026 (later): Warren answers from the records, conversation, stop, voice log

What changed (all on `accuracy-import-gate`; installer not rebuilt, as agreed):
- **Questions are answered from the household's own records.** A new reader (`apps/api/src/agent/data-questions.ts`) turns "how much did I spend on coffee last month", "my top 5 expenses", "when did I last pay rent", "compare this month with last month", "which category do I spend most on" into a query; the sums are computed in the database (`transaction.summary`, `GET /api/transactions/summary`) so the 16,000-character tool-output cap cannot cut a total. Answers say which dates were used and say plainly when nothing was found. A word that names a category is also searched in payee names at word starts (so "coffee" finds an uncategorised "Blue Tokai Coffee" and "rent" does not match "Current"). Respects private accounts.
- **Conversation.** After an answer the microphone stays on; a second question is heard and answered without pressing anything. Esc / the Stop button / saying "stop" stop Warren at once; Ctrl+Space turns the microphone off; it switches itself off after 45 s of silence.
- **Dictation.** Pre-roll (the first words are no longer lost), automatic gain, a tuned voice-activity gate. The remaining limit is the small English model (Moonshine tiny). A larger one would need a multi-GB download and the owner's yes; the voice log will show real transcripts to justify it.
- **Voice log** (`Settings`, "Keep a voice log on this computer"; `/data/logs/voice-debug.jsonl` in Docker). Digits masked, local only, owner can download/clear. **Currently on by default for testing; must default to off before any installer.**
- **Test script** with questions and commands to try and how to read the log: `docs/VOICE-TEST-SCRIPT.md`.

Numbers: API suite and web unit tests pass (see the commit message for counts); browser specs run one at a time on their own database.
Open for the owner: say yes to a larger speech model if the log shows mis-hearings; installer rebuild only on the owner's word.

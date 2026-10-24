# Plan v2

Supersedes the roadmap in FEATURE-AUDIT-AND-ROADMAP.md. Built from PLAN-COVERAGE.md (which traces all 229 Critical, High and Medium findings) and an audit of the first plan's own faults.

## 1. Faults in plan v1 (found by auditing it)

| # | Fault | Consequence | Fixed by |
|---|---|---|---|
| F1 | It covered 96 of 229 findings. 123 were orphaned, 30 of them High. | A "finished" roadmap would still leave known silent-corruption bugs (day/month swap, blank-date rows vanishing). | Every finding now has a phase (section 4); Low findings are not individually triaged and are said so. |
| F2 | Merge and cut came last, after the fixes. | Two import screens, two commit pipelines, two rule shapes, three goal models would each have been fixed, then merged. Wasted work and new bugs. | Each phase starts with its merge/cut step. |
| F3 | Verification ("does it add up") exists only in the browser. The server's import commit takes rows with no balances. | Any other client, or a UI bug, bypasses the one check that proves an import correct. | The check moves into core and the server (phase 1). |
| F4 | Phase 0 needed real statements that I do not have. | The plan was blocked before it began. | Start with a synthetic corpus, labelled synthetic; real statements validate later and are never a precondition. The arithmetic check does not depend on format beliefs. |
| F5 | Phase 1 was "large", with no shippable slices. | No point at which to test and release. | Phases are cut into slices, each ending in a release candidate with tests. |
| F6 | No rollback before changing import and learning logic. And the pre-migration backup I added **copies a live database folder and was never restore-tested**. | A bad import or a bad backup costs real data. | Phase 0 replaces it with a consistent dump and adds a restore test, plus a snapshot before every import commit. |
| F7 | The licence prompt runs a blocking dialog inside `setup()` on the main thread. Likely to hang the first launch of an unlicensed copy. (Hypothesis, to be proven.) | The published 0.2.0 may hang for exactly the case "reinstall on father's laptop". | Phase 0 reproduces it on a built app, fixes it, and keeps the test. |
| F8 | The release script builds and publishes without running any tests. | A failing build can ship. | Phase 0 adds a test gate. |
| F9 | Data-quality gate (insights) was scheduled before the things it needs: import period and closing balance (phase 1), uncategorised share (phase 2), foreign-currency "not counted" warning (phase 4). | It could not work as scheduled. | Dependencies in section 3; the warning moves earlier. |
| F10 | Signing-key change (one unprotected key signs updates, manifests and licences) was left to the end. | Changing the embedded key later needs a bridging release once more copies exist. Today, no one has run 0.2.0. | Decision for you in section 6; best done now. |
| F11 | Nothing protected existing households (the family's own data) from categorisation changes. | A "smarter" rule pass could silently recategorise history. | Hard rule: nothing recategorises past data without a preview and an undo. Migrations stay additive. |
| F12 | Accuracy targets assumed measurement. The product sends nothing anywhere, so there is no telemetry. | "Improved" could not be shown. | Measure on the corpus and on the simulated users below; never add telemetry without a decision. |
| F13 | Items needing a CA, a lender or counsel were scheduled as if buildable. | Building tax advice nobody qualified has checked. | Section 6 lists them as gated; nothing is built before sign-off. |
| F14 | "Simulated user testing" is not user testing. | False confidence. | Said plainly in section 5: it finds mechanical and clarity failures, not whether people want the product. A real session with your father remains the test that counts. |
| F15 | The reconciliation gate could reject legitimate statements (odd layouts), and users would abandon. | A good check becomes a wall. | The gate always offers "import anyway", records the difference on the batch, and shows it later. |
| F16 | Cutting passkeys, API keys and similar would delete features the server build uses. | Breaks your Docker deployment. | Desktop build hides them; server build keeps them. |
| F17 | Claims the registers marked unverified were treated as facts (day/month swap, Dr/Cr layout, OFX double count, rule delete cascade, licence dialogs, port reset). | Building fixes for bugs that may not exist. | Phase 0 proves or dismisses each with a test before any fix. |

## 2. Rules that apply to every phase

1. Prove a defect with a failing test before fixing it; the same test passing is the exit criterion.
2. A fix lands in one place that every caller uses. Merge or cut before fixing.
3. Nothing changes past data without a preview and undo. Migrations are additive.
4. Anything the person sees must say where it came from and be one click to change.
5. A check that blocks must also offer a way through, and must record that it was used.
6. Each slice ends with: all tests green, a simulated-user run, and a release candidate. It is not released until you say so.

## 3. Order and dependencies

```
P0 safety net and proof
 -> P1 import: cut/merge, then integrity   (needs M-004 balance view first)
 -> P2 categorisation: rule cleanup, tree dedupe, then the feedback loop
 -> P3 insights: one set of definitions, data-quality gate, then individual fixes
 -> P4 money core: merge goals/pots, then fix; plan; FX; net worth
 -> P5 platform: merges, privacy, business books, notifications, trims
```

Hard dependencies: balance view honours `opening_date` (M-004) before the OFX fix (I-028) and any opening-balance rule. Import contract (period, opening, closing, per-row balances) before the insights data-quality gate (N-018). Payee reader, then merchant key, then learn-on-correction, then apply-to-similar, then the payee-grouped worklist. Lock only changed fields (C-023/C-049) before learning is useful. One income/kept/spent definition (N-021) before the plan income basis (M-131). Dismiss store (N-017) before dismiss on duplicate charges, price change and subscriptions. Fixed desktop port (P-108) before judging passkeys and half-finished setup. The "N transactions not counted" warning (M-044, small) moves into P3.

## 4. The phases

Every Critical, High and Medium finding is listed in PLAN-COVERAGE.md; the orphan work items there (O1 to O29) are assigned below.

### P0: safety net and proof (small to medium)
- Prove or dismiss each unverified claim with a test on a synthetic corpus: C-010 rule dead category, I-008 Dr/Cr, I-009 card sign, I-010 day/month swap, I-013 blank-date rows, I-028 OFX double count, I-004 first sheet only, P-108 preference reset. Keep the passing ones as regression tests; for the failing ones the test is the exit criterion for P1/P2.
- P-167 and F7: reproduce the licence prompt on a built app, fix, keep the test (O27).
- P-108: fixed desktop port with fallback.
- F6: consistent database dump instead of a folder copy; a test that a backup actually restores; snapshot before every import commit; erase also removes backups (P-053, P-055, P-165).
- F8: tests gate in the release script.
- Decision items for you (section 6) so P1 knows what to build.
- Exit: every claim above is a green or red test; a built app starts unlicensed without hanging; a backup restores.

### P1: import (large; slices)
1. **Cut and merge first**: decisions on scan-a-statement (I-050), QIF, Mint/YNAB/Actual, settings CSVs (O9); one import screen, one commit path, one amount parser, with the opening-balance derivation shared (I-056, I-057, I-058, P-112).
2. **Balance view honours `opening_date`** (M-004, O15).
3. **Silent-corruption bugs** (O6): day/month swap, blank-date rows, first sheet only, 20,000-row cap, password PDF, 8-page OCR cap. Never silently.
4. **The contract and the gate** (F3, F15): rows carry balances; core and server verify; period, opening and closing stored on the batch; the person always sees a "difference" and can import anyway.
5. Dr/Cr flag column, card sign, show every row for every format, PDF wrapped rows, OFX double count, safe undo, transfer pairing only after confirmation (O8), category by full path with kind from the file (O4), duplicate model (O7).
- Exit: golden statements reconcile to the rupee or fail with a clear message; every format shows all rows before commit; undo spares manual entries.

### P2: categorisation (large)
1. **Cut and merge first** (O2): one rule storage shape, whole-word default, drop regex, drop effective date, remove dead code; category tree dedupe with a merge tool (O1).
2. Payee reader against the corpus (C-013), merchant key (C-014), one scored candidate pipeline (O3).
3. The loop: correction becomes memory, apply to similar with preview, lock only changed fields, provenance shown, rule shadow warnings, delete cascade, server sign check (C-030, C-032, C-034, C-035, C-023, C-049, C-021, C-010, C-052).
4. Payee-grouped worklist ranked by rupees (O5); the import review category step (C-053).
- Exit: measured on the corpus, share of rupees auto-categorised correctly after one import and ten corrections. Target set after the first measurement.

### P3: insights (medium)
1. **Merge first** (O10): one definition of income, kept, spent; one overdue query; one duplicate concept; one baseline; one dismiss store; collapse about 14 insight types to about 6.
2. Data-quality gate and period completeness (N-018) using P1's period data and P2's uncategorised share; the foreign-currency warning (M-044).
3. Individual fixes (O12), Left to Spend, salary detection, assistant dates (N-111), Indian statutory calendar (O11, **gated on a CA**).
- Exit: a half-imported household shows "your data ends on the 14th", not a number; a late-salary household sees no false alarm.

### P4: money core (medium to large)
1. **Merge first**: goals, pots, sinking funds into one model; properties into accounts; cut 3 to 4 plan templates (O14).
2. Then the fixes: goals earmarking and pace, FX, reconciliation visibility, account currency lock, plan from the held mix with tax and a range, cover sizing (O13, **gated**), net worth completeness (O18), price age (O19), loans, delete safety (O16, O17, O21).
- Capital-gains classes and cover sizing do not start without CA/CFA sign-off.

### P5: platform (medium to large)
Remaining merges (O20), privacy items (O24), password recovery and desktop auth decision (O26), automatic backup after the backup concepts are merged (O25), business books (O22, **gated on a CA**), notifications after alerts are merged (O23), UX trims (O28), brand-logo legal check (O29), release signing certificate.

## 5. Simulated user testing: what it is and is not

Method: a scripted persona drives the real built screens in a real browser against the real desktop engine on a throwaway data folder, using realistic synthetic statements. Each run records: could it finish the task without help, how many steps, what the screen said at each failure, and what a person would have to guess.

Personas: (1) a 60-year-old with an HDFC savings statement, newest first, who has never used a finance app; (2) a salaried 28-year-old with a card statement where purchases show as positive and a savings statement with a Dr/Cr column; (3) a household with a late salary; (4) someone who imports the same statement twice; (5) someone who imports a statement that does not add up.

Limits, stated plainly: the statements are synthetic, built from public knowledge of bank layouts, so they prove the code handles those layouts, not that every real statement parses. Scripted personas find mechanical and clarity failures. They cannot tell whether a person wants the product, trusts it, or is anxious about it. That needs your father and a few others, with real statements, watched.

## 6. Decisions and sign-offs needed from you

1. **Key rotation now** (F10): password-protect the update key and use a separate licence key. Free today only if nobody has run 0.2.0; it invalidates the licence files I issued (cheap to reissue). Do you or your father already have 0.2.0 installed?
2. **Cut or hide** (blocks P1): scan-a-statement, QIF, Mint/YNAB/Actual, settings CSVs.
3. **Desktop sign-in**: keep a password on a single-user PC, or make it optional?
4. **Needs a qualified person before building**: Indian statutory calendar, capital-gains classes, cover sizing, GST credit/debit notes, plan allocation wording, bank logos.

## 7. What is deliberately not in this plan

Live prices, bank connections, sync, mobile apps, speech and Mac/Linux builds stay on the product roadmap. Low-severity findings are not individually scheduled; they are reviewed at the end of the phase that touches their feature.

## 8. Second audit of this plan

| # | Fault | Fix |
|---|---|---|
| G1 | P0 mixes release-safety fixes with proof tests, so an early failure could stall the rest. | Order inside P0: (1) licence prompt on a built app, (2) fixed port, (3) backup that restores plus snapshot before import, (4) erase removes backups, (5) release test gate, (6) the proof corpus. The first five are independent and each ships on its own. |
| G2 | Decisions in section 6 could block P1 indefinitely. | Defaults apply until you decide: formats are **hidden, not deleted** (reversible); desktop keeps the password; no key rotation. Hiding is never wasted work, so P1 proceeds. |
| G3 | The licence prompt includes native dialogs that a browser test cannot see. | Test it by installing the built app to a temporary folder and listing the app's own windows by process, then removing it. |
| G4 | The backup change alters what is on disk (a dump file, not a folder). | Old folder backups are read as before; new ones are written as dumps; the restore test covers both. |
| G5 | Counting "findings fixed" can hide a fix that does not matter. | Each phase is judged by its exit test, not by how many IDs were closed. |

## 9. Progress (2026-10-24)

**P0 done and tested on a real installed build:** the start-up check that rejected every copy (0.2.0 is unusable) is fixed with a real-signature test; licence prompt no longer freezes the window; tampered file refused with a message; fixed port keeps saved settings across restarts; safety copies are consistent dumps that restore, taken before every import, and removed on erase; the release script runs tests first, signs the right installer for its version, and hides its console windows. Proof tests exist for I-004, I-008, I-010, I-013, C-010.

**Small items done:** I-013, I-010 (warning), I-004, I-005, I-014; C-010, C-052 (not yet on the import path), C-021; N-006/014/051, N-104, N-004 (no dismiss), N-111, N-034; M-001, M-004 (sign by kind); P-051, P-164, P-053 wording. Direction-aware balance check everywhere.

**Simulated users (6 personas, synthetic statements):** father (newest-first CSV), salaried (Excel with cover sheet), no balance column: finish with correct balances and no typed opening. Gaps found, all for P1: a Dr/Cr or Type flag column leaves the person stuck (no way to map it); a row with an amount but no date blocks the import with no way to correct it on screen; month-first dates import with only a non-blocking warning; the setup import takes about 4 s because of the safety copy.

**Not started:** P1 consolidation (one import screen and commit path, server-side balance gate, Dr/Cr and card sign, safe undo), P2 feedback loop, P3 merges and data-quality gate, P4, P5. Nothing committed; 0.2.1 not published.

## 10. Owner decisions (2026-10-24) and what they change

1. No publishing until every phase is done; one major release at the end. Key rotation is the last step before that release.
2. Every import type stays visible (nothing is hidden). Each therefore needs the same review and reconciliation as CSV/Excel.
3. The desktop app asks for a password. "Remember me" is allowed, stored securely and encrypted (design: a random device key in the Windows credential store encrypts a revocable device token; the password itself is never stored).
4. Importing must work for any bank and survive format changes: the reader infers the layout from the data and the arithmetic of the balance column, not from bank names or header words.
5. Dates are normalised to DD/MM/YYYY for India; ambiguous numeric dates are read day-first and shown back in that form. Other countries decided later.
6. A row with a missing value is shown to the person with options (skip it, use the previous row's date, type the value, cancel).
7. A statement must add up. A statement that does not add up is not imported; the app finds where it breaks and offers repairs. A file with no balance column cannot be proved and is labelled unverified.
8. Plan templates: keep the 3 most different, remove 4, and show them in a collapsible right-hand panel.
9. Tax/legal items (statutory calendar, capital-gains classes, cover sizing, GST credit/debit notes, plan wording) are built now and flagged for CA/lawyer sign-off; removed later if they say no.
10. Setup: the "label five sample rows / pick favourite categories" step is removed (done). Categorisation must work out of the box on common Indian household and personal spending.

Migration numbers are reserved per workstream to avoid collisions: 031 categorisation, 032 insights, 033 money core, 034 desktop auth, 035 import, 036 platform. Migrations stay additive only.

## 11. Progress update (2026-10-24, later)

**Done since section 9, each with tests:**
- Import gate on the server: a statement whose balance chain breaks is refused (422, line named, nothing written); a statement with no balance column is written and labelled unverified. "Import anyway" removed from the Import page, owner rule 7 kept. Migration 035 records each batch's period, opening and closing.
- Continuity across imports (A2): gaps, overlaps and balances that do not carry over, per account. `GET /api/import/continuity`.
- Import and Onboarding send each row's line and printed balance; the Dr/Cr column can be chosen on screen.
- The import path now uses the one categoriser (`categoriseRows`).
- Household model (A5/A6) and handle reading (A4), with a "Guess" label (A7, migration 038). See PLAN-V3-ACCURACY.md for measured numbers.
- Every date shown to a person is DD/MM/YYYY (G).
- Fixed: a blank balance cell was wrongly reported as a broken chain; a stale `.xls` message expectation.

**Still not done (honest list):** staged formats (QIF, OFX, Mint/YNAB/Actual, PDF, scans) do not yet run the gate; P1 repair search (A1); layout memory (A3); P2 category-loop web screens; P3 insight merges; P4 money core (migration 033 is not written, so goals/pots/sinking-funds merge has not started); P5 platform work; release, licence and key rotation (last, per owner decision 1).

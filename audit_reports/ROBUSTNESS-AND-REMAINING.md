# Robustness findings and what is left

Written 2026-10-28. Companion to REMAINING-WORK-AUDIT.md (atomic status per planned item). This file answers two
questions: what has broken or could still break for a real user, and what is left to build to finish every phase.

## 1. What actually broke, and how it is now guarded

| # | What the user saw | Cause | Fix | Guard against a repeat |
|---|---|---|---|---|
| 1 | "15 rows can't be read: Unreadable date ********" | A masked divider row of stars under the header was counted as a transaction | Decorative rows are skipped, and blanked before layout detection | Generator draws masked rows; unit tests |
| 2 | Two blocking errors at the end of a real statement | The bank's STATEMENT SUMMARY block (totals under labels on the row above, Dr/Cr counts) was read as transactions | The summary marker ends the table, in the row reader and in layout detection | Generator draws summary blocks; unit test |
| 3 | (found by tests, not yet seen by a user) A short statement with a summary block read as "not a bank statement" | Summary numbers confused column detection, so no layout was found | Table cut at the marker before layout detection | Layout suite, about 1,800 generated statements |
| 4 | (found by tests) Narrations gaining text like "Generated on 25/10/2026" | Page furniture after a transaction was glued on as a wrapped line | Printed-on, page and branch lines are skipped | Generator draws page furniture; unit test |
| 5 | (found by tests) A row of column numbers (1, 2, 3...) under the header read as a transaction, or broke layout detection | Numbers looked like data | Column-number rows are skipped and blanked | Generator draws them; unit test |
| 6 | Setup asked for bank and account type that the statement already states | Not read from the statement | Read from the rows above the table only, then pre-selected | Not yet unit-tested (it sits inside the Onboarding page) |

Lesson: each of these was a kind of row the reader had not seen. The protection is to keep adding to the generator the
odd rows that real statements carry, and to run every real file the owner has through the reader before each build.

Real-file check (2026-10-28, 15 ICICI statement files): all read with zero issues; 14 verify to the cent; 1 is refused
correctly because the bank's own running balance disagrees with a printed amount on one POS row.

## 2. Where it can still break (not yet tested, ordered by likelihood)

Import
1. **Only one bank's real files have been run.** All 15 real statements are ICICI. HDFC, SBI, Axis, Kotak, Yes, IDFC and
   others are covered only by synthetic layouts. Ask the owner for anonymised samples from each and add them as fixtures.
2. **Credit-card statements from real banks.** Only synthetic card layouts exist.
3. **PDF statements.** Wrapped rows, multi-column layouts and scanned (image) PDFs are unverified; password-protected PDFs
   have a message but no test on a real file.
4. **Spreadsheet quirks:** several sheets, hidden sheets or rows, merged cells, times inside date cells, numbers stored as
   text with a trailing sign, scientific notation. Some are handled; none are in the generator.
5. **Text-file quirks:** semicolon or tab separators, UTF-16 or Windows-1252 encoding, quoted narrations containing line
   breaks. Not in the generator.
6. **Very large files.** Over 20,000 rows is refused with a message; the 5,000-row review limit for staged formats blocks
   the import. Both are safe but unfriendly; a "split it for me" option would be better.
7. **Blank-date rows.** The reader names them but the screen does not yet offer the four options (skip, use the previous
   row's date, type it, cancel) the owner asked for.
8. **Setup bank detection** matches a fixed list of bank names against the text above the table. A bank not on the list
   is simply not detected (the person chooses). It should have a unit test and the list should grow.

App
9. **Clean-machine test.** The installer has been run only on the owner's PC and a temporary folder. Not tested on a clean
   Windows install, with antivirus, or with a restricted account.
10. **Remember-me with the real Windows Credential Manager** has not been tested on an installed build.
11. **Upgrade path.** Installing 0.2.x over an earlier version with existing data is tested only by unit tests of the
    snapshot and migration code, not on an installed build.
12. **Browser click-through.** The Import page (gate, continuity, repair options), Categories worklist, Transactions
    "Guess" badge and the new setup preview have been type-checked and API-tested but not clicked through.
13. **Accessibility and small screens** have not been audited for the new screens.
14. **Error messages.** Many API refusals say what is wrong but not what to do. A pass over every message is needed.

Data
15. **Categorisation accuracy is measured on synthetic lines only.** The 100% corpus figure is optimistic by construction.
    The owner's 15 real statements are the first real test; they should be labelled once and kept as a regression set.
16. **Merchant list.** 16 verified brands plus 336 unreviewed Wikidata records. The target of thousands is far off.

## 3. What is left to build, by phase

| Phase | Done | Left |
|---|---|---|
| P0 safety net | Licence prompt, tamper check, port, backups, snapshots, release test gate | Kept regression test for the licence dialogs on a release build |
| P1 import | Balance gate, continuity, repair options, staged formats labelled, every row shown, Dr/Cr column, summary and furniture rows | On-screen blank-date options; duplicate model (looser key, tombstones); transfer pairing only after confirmation; category by full path; real-bank fixtures; PDF and text-file quirks |
| P2 categorisation | Handles, person rule, household model, worklist, learn on correction | Apply-to-similar preview; import review category step; measured accuracy on real statements; wider merchant list |
| P3 insights | One set of definitions, dismiss store, calendar (needs CA) | Data-quality gate wired to batch periods; remaining insight fixes (see audit) |
| P4 money core | Plan templates cut, account currency lock | Everything else: migration 033, merge goals / pots / sinking funds, net worth completeness, price age, loans, delete safety, average cost; cover sizing and capital gains need CA/CFA |
| P5 platform | Desktop password and remember-me, backup lists skipped files, licence bundled in installer | Merges (Holdings/Investments, exports, backups), privacy items, due-bill notifications, UX trims, GST notes (CA), logo review (counsel) |
| Release | Installer builds and signs | Key rotation, then the public release, both need the owner's approval |

Honest status: P0 is essentially done and P1 and P2 are most of the way. P3 is partial. P4 and P5 are mostly not started.
No phase beyond P0 can be called complete yet.

## 4. Suggested order

1. Owner supplies anonymised statements from other banks and a card statement; add them as fixtures and fix what breaks.
2. Blank-date options on screen; setup bank-detection test.
3. Browser click-through of every changed screen; fix what it shows.
4. Clean-machine and upgrade tests of the installer.
5. P3 data-quality gate, then P4 migration 033 and the merges, then P5.
6. Only then key rotation and the release.

# Parsing benchmark (plan v6, R0)

Run: `cd apps/api && BENCH_REPORT=1 TEST_DB=pglite npx vitest run test/parsing-benchmark.test.ts`
Code: `apps/api/test/parsing-benchmark.test.ts`. It also runs with the normal API suite, and fails if any format drops below
100% exact.

## What it measures
Generated statements (the same seeded generator as the layout suite: many bank layouts, amount styles, date styles,
banners, repeated headers, footers, masked divider rows, summary blocks, page furniture) are written as REAL files in each
format below, read back through the readers the app uses (`apps/api/src/spreadsheet.ts`, then `analyzeStatement`), and
compared with the ledger each was made from.
- **Exact:** every row's date, amount and description came back right, with no extra or missing rows.
- **Proven:** the balance column added up and the statement could be committed.

## Baseline, 2026-10-29 (60 generated statements per format; formats that cannot carry a spreadsheet date serial skip those)

| Format | Statements | Exact | Proven |
|---|---|---|---|
| xlsx | 60 | 100% | 100% |
| xls (BIFF8) | 60 | 100% | 100% |
| xls (HTML table) | 54 | 100% | 100% |
| csv comma, UTF-8 | 54 | 100% | 100% |
| csv comma, UTF-8 with BOM | 54 | 100% | 100% |
| csv semicolon, UTF-8 | 54 | 100% | 100% |
| csv tab, UTF-8 | 54 | 100% | 100% |
| csv comma, UTF-16 LE with BOM | 54 | 100% | 100% |
| xlsx, padded cells | 60 | 100% | 100% |
| xlsx, non-breaking spaces in amounts | 60 | 100% | 100% |
| xlsx, Unicode minus sign | 60 | 100% | 100% |
| xls (BIFF8), cover sheet first | 60 | 100% | 100% |
| xlsx, cover sheet first | 60 | 100% | 100% |
| csv, padded cells | 54 | 100% | 100% |
| csv, Unicode minus sign | 54 | 100% | 100% |
| csv, non-breaking spaces in amounts | 54 | 100% | 100% |

Speed (largest real statement, 1,336 transactions, 451 KB .xls, this machine): read 0.19 to 0.27 s, full analysis with the
balance proof 0.12 to 0.17 s. Speed is not a problem; a faster language cannot raise accuracy.

## Defect this benchmark found, and fixed
With a cover sheet first, a statement sheet that carried a summary block scored zero in the sheet picker, so the cover page
was read and no rows came back. Cause: the picker judged the raw sheet, while the analyser first removed decorative rows and
the summary block. Fix: one shared `cleanStatementTable` in core, used by both. (An earlier version of this benchmark also
had its own bug: backslashes in two quirk patterns were lost, so two formats were not testing what they claimed; fixed,
and the results above are from the corrected run.)

## What it does NOT cover yet (so 100% here must not be read as 100% on every real file)
1. **PDF statements** (text layer): not generated as real PDFs yet. The weakest area. Needs a PDF writer for fixtures and a
   position-based row builder to compare.
2. **Scanned statements and photos** (OCR).
3. **Real files from other banks.** Only 15 ICICI statements exist (all read with zero issues, 14 verified). Other banks'
   anonymised statements, and a credit-card statement, are the most valuable additions.
4. **Password-protected files, legacy encodings such as Windows-1252, quoted narrations with line breaks, merged cells,
   hidden sheets or rows, scientific notation, numbers stored as text with a trailing sign.**
5. **Mutual-fund CAS statements** (a candidate library, casparser, is MIT).

## Rule for adopting any other reader or library
A candidate (for example calamine for spreadsheets, or a position-based PDF reader) replaces ours only if, on this
benchmark plus the real files, it scores strictly higher on exact and proven, and does not lose on any format. It must
also pass the licence rule (MIT, Apache-2.0, BSD, ISC, CC0, CC-BY, OFL only) and be logged in the licence register.

# Import pipeline: atomic feature audit (scratch)

Scope: everything between "a file/photo arrives" and "rows sit in `transactions`", including the scan (OCR) path that feeds it.
Method: read the code; nothing was run except where stated. **Verified** = read in the cited lines. **Unverified** = inferred, not run.
Severity: Critical (silently wrong money), High (wrong/lost rows or missing guard), Medium (wrong in common cases, visible), Low (polish).
Status is what the README claims (Available/Beta) with my own call in brackets where they differ.
Not read (so not judged): `documents/bill.ts`, `payslip.ts`, `policy.ts`, `lease.ts`, `apps/web/src/lib/ocr/*` engine/worker, `components/DuplicateReview.tsx`.

Short paths: API = `apps/api/src`, CORE = `packages/core/src`, WEB = `apps/web/src`.

Pipelines (there are TWO commit paths, which is itself a flaw, see I-060):
- **A. Plain statement** (CSV/XLS/XLSX): `POST /api/import/parse` -> table; mapping + normalising + balance check run **in the browser** (CORE/importing.ts); `POST /api/import/commit` (API/routes/importing.ts).
- **B. Staged** (PDF, QIF, OFX, Mint, YNAB, Actual, trades/accounts/categories/merchants/rules CSV): `POST /api/import/stage` -> `import_sessions` (1-day expiry) -> summary dialog -> `POST /sessions/:id/commit` -> `commitStaged` (API/import-service.ts).
- **C. Scan**: OCR in browser -> CORE/documents/* -> draft -> for statements calls path A's `/api/import/commit`.

---

## Layer 1: reading the file

### I-001 File-type routing
- Status: Available. Does: `/parse` treats everything as xlsx-or-CSV (API/routes/importing.ts:33); `/stage` sniffs `%PDF-`, zip/OLE/HTML, QIF header, OFX header, else CSV (API/routes/staging.ts:116-141).
- Flaws: a QIF/OFX/PDF dropped on the plain importer is parsed as CSV garbage rather than redirected (importing.ts:33); the plain importer's file picker only accepts `.csv,.xls,.xlsx` (WEB/pages/Import.tsx:324) so the user must know to use the second dialog. Medium.
- Verdict: **Merge** into one drop zone that routes by content.

### I-002 CSV reader
- Status: Available. Does: Papa.parse, BOM strip, guesses `, ; \t |` (API/spreadsheet.ts:57-66).
- Flaws: **UTF-8 only** (`buffer.toString("utf8")`, spreadsheet.ts:58). The Windows-1252 fallback exists (import-service.ts:45) but is used only by path B, so a cp1252 bank CSV on path A gets "�" in narrations, which then feed duplicate keys, rule matching and payee names. Medium. Silently capped at 20,000 rows (`slice(0, MAX_ROWS)`, spreadsheet.ts:64). See I-005.
- Verdict: **Keep**, but one shared `decodeText` for both paths.

### I-003 Text decoding fallback
- Status: Available (path B only). Detection is "contains U+FFFD" (import-service.ts:47). Works for cp1252; not for other legacy encodings. Low.
- Verdict: **Merge** into I-002.

### I-004 XLSX / XLS / HTML-table reader
- Status: Available. SheetJS, `cellDates:true`, dates rendered with local `getFullYear/getMonth/getDate` (spreadsheet.ts:45-49).
- Flaws: **only the first sheet is read** (spreadsheet.ts:28); `sheetNames` is returned to the client but the UI never uses it (grep: no `sheetNames` in Import.tsx). Banks that put a summary/cover sheet first import the wrong data or fail. High. Date round-trip through a JS `Date` + local getters can shift a day in some timezones, **unverified** (SheetJS behaviour). Password-protected workbooks fail with the generic "could not be read" (importing.ts:43). Medium.
- Verdict: **Keep**; add sheet picker (or auto-pick the sheet that contains a header row).

### I-005 Row cap (20,000)
- Status: Available. `MAX_ROWS` applied by reader; commit schema also `.max(20000)` (CORE/schemas.ts:196).
- Flaws: path A tells the user only as small grey text in the mapping step (Import.tsx:351); path B (`readTable`, staging.ts:82-85) **never tells them**. A multi-year export loses its tail silently. High.
- Verdict: **Keep**, make truncation a blocking warning; chunk instead of cap.

### I-006 Password-protected PDF
- Status: not supported. `pdfText` is called with no password (import-service.ts:51-56); any failure becomes "That PDF could not be read. Is it a bank statement with selectable text?" (staging.ts:123). Indian bank PDFs are very commonly password-protected, so the message points the user at the wrong cause. High (feature gap, misleading error).
- Verdict: **Add** (password prompt) or at least a specific message.

---

## Layer 2: plain-statement understanding (path A, runs in the browser)

### I-007 Header-row detection
- CORE/importing.ts:73-84: first of the first 40 rows with a date word and a money word; else row 0. Falls back silently to row 0 when nothing matches. Low-Medium: user can override (Import.tsx:358-379). Verdict: **Keep**.

### I-008 Column auto-mapping
- CORE/importing.ts:54-112 regex lists. Flaws: `debit`/`credit` regexes `/dr\b/`, `/cr\b/` also match header text like "Cr/Dr" indicator column or "Cheque Dr"; first match wins, so a **Dr/Cr indicator column can be taken as the debit column**. Medium, unverified against real headers. No mapping field exists for a separate **"Dr/Cr" flag next to a single Amount column** (ColumnMapping, importing.ts:21-36): the amount is read unsigned, so debits import as **income**. **Critical** when the bank uses that layout (Kotak/Axis-style exports; layout assumed, not tested here). The running-balance check would catch it only if a balance column is also mapped.
- Verdict: **Keep**, add the Dr/Cr-flag mode.

### I-009 Manual column mapping UI
- Import.tsx:347-493. Flaw: `invertSign` exists in the model (importing.ts:35,167) and in Onboarding (Onboarding.tsx:454) but **has no control on the main Import page** (grep: only Onboarding). Credit-card statements where purchases are positive cannot be flipped there: spend imports as income. High.
- Verdict: **Merge** with I-056 (one mapping component, with sign control).

### I-010 Date parsing and date order
- CORE/dates.ts:59-97. Default "dmy" for all numeric dates; the user picks dmy/mdy (Import.tsx:380-392). **No auto-detection** (QIF has one, formats.ts:211; plain CSV does not). With a wrong choice, days >12 error out visibly but days <=12 **swap day and month silently**. High. Two-digit year = 2000+yy (dates.ts:101) fine. Excel serial numbers as text are rejected visibly (error row), not guessed. Good.
- Verdict: **Keep**; borrow QIF's `detectDateOrder` and warn on ambiguity.

### I-011 Amount parsing (`parseMinor`)
- CORE/money.ts:196-259. Handles Rs/INR/symbols, lakh grouping (any comma grouping accepted), `(x)`, `x Dr/Cr`, trailing minus, refuses >2dp non-zero and ambiguous text. Strict, bigint, no floats. This is the good part of the pipeline.
- Flaw: grouping is not validated (`1,2,3` accepted), Low. Numeric xlsx cells arrive as JS numbers and go through `String(number)` (importing.ts:162); fine for 2dp, **unverified** for values like 1e21.
- Verdict: **Keep as the single parser** (see I-058 for the three copies).

### I-012 Sign modes
- (a) one signed column; (b) debit + credit columns: `credit - |debit|` (importing.ts:182), both filled = error (177), both empty = skipped (183); (c) `invertSign` (167). (b) is solid. Missing: (d) amount + Dr/Cr flag column (see I-008). Verdict: **Keep**.

### I-013 Row skipping rules
- importing.ts:144-152: all-blank rows and any row with **empty date cell** are dropped and counted as "blank or total rows skipped". Flaws: (1) banks/Excel exports that merge or blank repeated date cells make **real transactions with amounts vanish** (High, plausible, bank-specific, unverified); (2) wrapped narrations (continuation row, no date) are dropped, so the payee is **truncated** and the label "total rows" is wrong (Medium); (3) Import button stays enabled with errors present (Import.tsx:585-591), and only the first 20 error lines are shown (Import.tsx:536).
- Verdict: **Keep**, but a skipped row that has a non-empty amount must become an error row, and continuation rows should append to the previous narration.

### I-014 Opening/closing balance rows
- Not recognised as such; they pass only because they usually have no debit/credit (importing.ts:183) or no date (148). In single-amount mode a "Closing Balance" row with a date errors (visible). Low-Medium. Verdict: **Keep**, add explicit detection and use them for I-015.

### I-015 Running-balance check
- `verifyRunningBalance` CORE/importing.ts:236-249; used in Import.tsx:83,510-529 and Onboarding.tsx:326. Flaws:
  1. Only checks consecutive rows against each other; it **never ties to the account's existing balance, the opening balance, or the statement's closing balance**. The balance column is then **discarded**: `/commit` has no balance field (ImportCommit, schemas.ts:184-198; `balanceMinor: null` importing.ts route:65). After import nothing can be reconciled. High.
  2. Assumes oldest-first. A newest-first export fails on every row (false alarm), which trains users to ignore the warning. Medium.
  3. Report says "row N" but N is the index among rows that have a balance, not the file line (importing.ts:245 vs Import.tsx:519). Low.
  4. On the main page it is **advisory** (Import.tsx:524-529; the button is not disabled), on Onboarding it **blocks** (Onboarding.tsx:326-330). Same check, two behaviours. Medium.
  5. Appears only if a balance column is mapped; nothing says "no check was possible". Medium.
  6. Path B (PDF/QIF/OFX/Mint...) has **no balance check at all**.
- Verdict: **Keep and strengthen**: compare first-row balance minus amount to the account balance, last row to closing, detect order, block on mismatch, make it available to path B.

### I-016 Review screen (plain)
- Import.tsx:495-596: badges (ready / unreadable / skipped / balance), first 15 rows, "importing again is safe". Flaws: only 15 of up to 20,000 rows visible and no totals (money in / out, date range, count per month) to compare with the bank's own totals, **unlike path B which does show in/out** (summarise, import-service.ts:150-155). No search/sort. Medium.
- Verdict: **Merge** with I-032 into one review component showing totals + sample + problems.

### I-017 Multi-file queue
- Import.tsx:67-131: up to 10 files, **all into the one account picked first** (handleFile uses `accountId` from state, Import.tsx:88). Importing several accounts' files together puts them in one account. Medium (silent if the user does not notice).
- Verdict: **Keep**; ask account per file or detect from filename/last4.

---

## Layer 3: writing rows (path A commit)

### I-018 Transaction insert + batch record
- API/routes/importing.ts:75-149 inside one DB transaction (`withTransaction`). Insert uses `ON CONFLICT (account_id, external_key) DO NOTHING` (127). Atomic: good. Post-steps (`runRules`, `flagImportDuplicates`, `suggestRefunds`, audit) run **after** commit outside the transaction (151-169): if one throws, the client gets an error although rows are in. Safe on retry (all skipped) but confusing. Low.
- Verdict: **Keep**.

### I-019 Duplicate key (exact)
- `rowKeys` CORE/importing.ts:210-223: `date|amount|normalized description|normalized reference|occurrence#`; unique index `tx_external_key_unique` (migrations/001_core.sql:104). Strengths: idempotent re-import of the same file; two identical coffees on one day kept. Flaws:
  - False negatives (double count): any change in text or in date semantics between exports (CSV vs PDF vs OFX; user maps a different description/reference column; bank edits narration; value date vs transaction date) gives a different key. OFX rows use `ext:<FITID>` (import-service.ts:403) while CSV rows use content keys, so **OFX then CSV of the same month double counts** (only flagged, see I-020). High.
  - A transaction the user **deleted** is re-created by the next import (key gone). Medium.
  - Occurrence counter is per file; overlapping statements are fine only if both files contain whole same-day groups. Low.
- Verdict: **Keep exact key; add a second, looser key** (account+amount+date+first N chars) to catch cross-format repeats at import time, not afterwards.

### I-020 Possible-duplicate flagging
- `flagImportDuplicates` API/statement-reality-service.ts:180-223 + `judgeDuplicate` CORE/statementRealities.ts:188-199. Same account, **same amount**, within `importDuplicateDays` (default **1**, range 0-7, CORE/settings.ts:108), different batch. The new rows **stay in the books**; pairs are listed for a person. Flaws:
  - Until decided, balances, spend and insights are **double counted** (the comment at statement-reality-service.ts:177-178 says so).
  - Window of 1 day misses the usual 2-3 day value-date vs posting-date gap (weekends) so those are never flagged. High.
  - Weak matches (no payee similarity) are flagged too (`strong:false` still inserted, 215-221): noisy for repeated same-amount spends (rent shares, daily chai).
  - Duplicates inside one batch are never flagged (`IS DISTINCT FROM` batch, 202).
- Verdict: **Keep**, but make strong matches skipped-by-default with an "undo skip" list instead of added-by-default.

### I-021 Duplicate resolution (keep / remove)
- API/routes/statementRealities.ts:204-263. "Remove" **deletes the newly imported copy** (219-224); its external_key disappears, so **re-importing that file brings the duplicate back** and re-flags it. Batch "remove" with `onlyStrong:false` deletes weak pairs too (lines 249-252): a legitimate different transaction with the same amount can be deleted in one click. Medium-High.
- Verdict: **Keep**; on remove, keep a tombstone key; confirm before batch-removing weak pairs.

### I-022 Pending-purchase promotion
- `promotePending` API/statement-reality-service.ts:137-174 + `matchPending` CORE/statementRealities.ts:216-222. Same amount and date within `pendingMatchDays` (default 4) claims the pending entry. **Payee similarity is used only to sort, never to reject** (CORE:217-221): an unrelated statement row of the same amount within 4 days is absorbed into the person's pending entry, so the **real narration is lost and no row is inserted for it**. Medium-High. The promotion also stamps `import_batch_id` on the manual entry (statement-reality-service.ts:162), which matters for I-024.
- Verdict: **Keep**, require similarity >= threshold or exact-amount-unique.

### I-023 Categorise at import
- Path A: user hint (merchant fingerprint) first, else rules `pickCategory` (importing.ts route:106-112); hint-derived categories are stored as `categorized_by='user'` (118) although nobody confirmed them. Path B: category text from the file creates categories and **locks** them (`locked_attrs ARRAY['category']`, import-service.ts:434-435) so rules can no longer fix them; `runRules` runs afterwards in both. Two different precedence orders. Medium.
- Category creation (path B): `catIds` is keyed by **leaf name only** (import-service.ts:301,311), so "Food:Other" and "Transport:Other" collapse into whichever "Other" exists first. A category's kind is taken from the **sign of its first use** (428), so a refund imported first makes "Shopping" an income category. High (this feeds categorisation, the core USP).
- Verdict: **Keep, but fix**: key categories by full path; kind from the file/parent, not first row.

### I-024 Undo a batch
- `DELETE /batches/:id` API/routes/importing.ts:208-233 and UI Import.tsx:176-184,636,661. Deletes every transaction with that `import_batch_id`. Flaws: (1) one click, **no confirmation** in the history list (Import.tsx:661); (2) deletes rows the person has since **edited, categorised, split or attached** to, with no count of such edits; (3) a pending purchase promoted by this batch (I-022) carries the batch id, so undo **deletes the person's own manual entry** instead of reverting it to pending; (4) for path B it does **not remove created accounts (with opening balances), categories, merchants, tags or rules** (commitStaged creates them, import-service.ts:261-370), only the rows. High.
- Verdict: **Keep**; make it revert promotions, warn about edited rows, and list what else the import created.

---

## Layer 4: other file formats (path B)

### I-025 Stage / commit session
- API/routes/staging.ts:87-275. Good: session claim `UPDATE ... status='staged'` prevents double commit (229-234); everything in one DB transaction (228), so a failed trade/category rolls back the lot. Session expires after 1 day (migration 012). Rate limited. `staged` JSON holds the whole file in the DB (20k rows) until expiry: privacy note, Low.
- Verdict: **Keep**.

### I-026 Staged review dialog
- WEB/components/ImportOther.tsx:259-381. Shows counts, date range, **in/out totals**, account mapping, up to 8 new categories, up to 6 warnings. **No list of rows at all.** For PDF the parser itself says "Every row is a candidate for a person to check" (formats.ts:833-834) and the UI warning says "check every row" (formats.ts:887), but the person cannot see a single row before pressing Import. Totals can be compared with the bank only if the person has the bank's totals. **High** (PDF and QIF are the formats most likely to contain misreads).
- Verdict: **Merge** with I-016 into one review component with a row table.

### I-027 QIF parser
- CORE/formats.ts:190-440. Strengths: date order detection with ambiguity warning (211-223), splits validated to sum (428-436), investment actions mapped, opening balance rows. Flaws: fallback order is "mdy" for QIF and for Mint/YNAB/Trades (formats.ts:307,607,676) but "dmy" for PDF and the plain importer; an Indian user with an ambiguous file gets US order plus a warning. Medium. Transfer markers `[Account]` are parsed into `transferTo` (410-411) but **commit never uses `transferTo`**; only a count is shown (import-service.ts:179) and the UI says they "will be paired" (ImportOther.tsx:349). Pairing actually relies on amount+date matching later (I-041). Medium. Entries with unreadable date/amount are skipped with a warning only (332,399); warning list is unbounded, UI shows 6.
- Status: Available (README). Verdict: **Keep**? It is a legacy format; keep only if users bring Quicken data. **Candidate to remove or hide** behind "other tools".

### I-028 OFX/QFX parser
- formats.ts:443-501. SGML and XML tolerant. Flaws: **statement balance becomes the new account's opening balance** (475-476 -> import-service.ts:269-273, `meta.balanceMinor` with `meta.balanceDate`=statement END date), and `account_balances` = `opening_balance + SUM(all transactions)` with **no date filter** (migrations/008_typed_accounts.sql:54). Creating a new account from an OFX therefore shows **closing balance + the file's own movement** (double counted). **Critical for "create new account" via OFX**; unverified by running, derived from the SQL above. Account name is only the last 4 digits of ACCTID (469): two accounts ending the same collide in the mapping. DTPOSTED time/zone is dropped (448-451), so a GMT timestamp near midnight can land a day off (unverified bank-specific). The FITID makes dedupe strong (good) but see I-019 for cross-format repeats.
- Verdict: **Keep** (best-structured format: signed amounts, ids), fix opening balance = closing minus sum(transactions).

### I-029 Mint parser / I-030 YNAB parser / I-031 Actual parser
- One shared function (formats.ts:599-657). Mint: amount sign from "Transaction Type" debit/credit (625-628). YNAB: outflow/inflow columns. Actual: signed. Flaws: header autodetect is word-based and brittle (543-572: `Actual` requires `!description`); sign convention for an unknown variant is guessed (`inflows_positive`, 616); dates default to mdy. Category text creates categories (I-023). Low-Medium. Usage evidence: none in code; these exist for switchers from other apps.
- Verdict: **Merge** into one "Spreadsheet from another app" with an explicit sign/date choice. **Candidate to remove** unless there is a real user asking (YAGNI).

### I-032 Table-format auto-detect
- `detectTableFormat` formats.ts:543-572 (shown above). A plain statement that happens to have "name, currency, balance" headers is misclassified as an accounts file. Low. Verdict: **Keep**.

### I-033 PDF statement text parser
- formats.ts:822-890; engine `unpdf` (import-service.ts:51). Status: Available [should be **Beta**]. Flaws, all **verified in code**:
  1. Line is a candidate only if it **starts with a date and has a money token on the same line** (848-849). A transaction whose amount wraps to the next line, or whose narration wraps before the amount, is **dropped silently**. No count of dropped lines, no warning beyond "check every row".
  2. With >=2 numbers it takes last = balance, second-last = amount. Amounts appearing in the narration ("Charges 18.00 ...") break this. When `balance - previousBalance` is neither +amount nor -amount, the code **substitutes the balance delta as the amount** (871). Dropped rows (1) are therefore silently absorbed into the next row's amount: the total is right, the rows are wrong. High.
  3. First row has no previous balance: sign taken as printed (874), so the first transaction can be the wrong sign. Medium.
  4. With one number per line (typical credit-card statements) the sign is what is printed: purchases positive, payments marked "Cr" also positive (878). **Card purchases import as income.** Critical for card statements.
  5. Balances parsed are not kept, so no reconciliation (I-015.6).
  6. Multi-column text order from PDF.js (`mergePages:true`) is not validated: unverified.
  7. Test covers only 3 clean lines with a balance column (apps/api/test/formats-backup.test.ts:359-372).
- Verdict: **Keep as Beta, rebuild around balance reconciliation**, or remove until it can show the rows and reconcile. Highest-risk parser in the product.

### I-034 Trades CSV
- formats.ts:669-700 + import-service.ts:493-563. Refuses a sale that leaves a holding below zero (556-560): good guard. Flaws: cash leg `settles_cash=true` always (527): importing historical trades **also moves cash** in that account unless the cash already exists, double counting an investment account that was funded from elsewhere (unverified, depends on account semantics). Tickers matched by `upper(ticker)` ignoring exchange (508): same ticker on NSE/BSE merge. Currency mismatch throws (501) - good. Dates default mdy. Medium.
- Verdict: **Keep** (investments are in scope), separate from the bank-statement importer in the UI.

### I-035 Accounts CSV (opening balances)
- formats.ts:730-753; import-service.ts:261-292. Opening balance/date taken from file or "earliest transaction date" else today (273). If opening date is the day of the first transaction, the `account_balances` view still adds all transactions (no date filter), so it is only right if the balance really is "before" them. The Onboarding path enforces opening-date < first-transaction-date (Onboarding.tsx:340-345); path B does not. Medium.
- Verdict: **Merge** the opening-balance rule into one place (account creation).

### I-036 Categories CSV, I-037 Merchants CSV, I-038 Rules CSV
- formats.ts:755-820, import-service.ts:327-357,566-585. Rules resolved by names; a rule whose condition names a missing category/merchant/tag is **silently skipped** (`continue`, 568-570) and not counted or reported; rules are inserted with fixed priority 100 (573). Medium (migration of rules loses rules without telling).
- Verdict: **Keep**, report skipped rules; or **merge** categories/merchants/rules into one "settings backup" (there is already backup/restore, `routes/backup.ts`) and **remove** the three CSV importers if backup covers the need.

### I-039 Account mapping at commit
- import-service.ts:235-293. "Create new account" kind/currency chosen from file; name `""` becomes "Imported account". Fine. Matches by case-insensitive name only (summarise, 134). Low.
- Verdict: **Keep**.

### I-040 Templates download
- staging.ts:33-77, 278-288. Fine; CSV injection not an issue (static). Low. **Keep**.

---

## Layer 5: after the rows are in

### I-041 Transfer pairing
- API/transfers-service.ts:154-222, CORE/transfers.ts:44-114. Pairs outflow/inflow in different accounts with **identical amount within `transferMatchDays` (default 4)**; no narration signal. Pairs are created `pending` but `is_transfer=true` is set on both legs immediately (linkTransfer 113-117), so both are **excluded from spend/income before anyone confirms**; ambiguous pairs are still linked (`isAmbiguous` only increments a counter, 206-213). A friend paying back exactly what you paid out, or equal rent in/out, disappears from spend and income. High for insights accuracy. Runs after path B commit (staging.ts:249), by the daily job (recurring-service.ts:459-462) and manually; **not at path A commit**. O(outflows x inflows) over up to 20,000 legs (CORE:54-57): slow on the desktop engine, unverified.
- Verdict: **Keep**, but auto-link only unambiguous pairs with a narration/own-account signal; leave the rest as suggestions (as refunds already do).

### I-042 Refund suggestion
- API/statement-reality-service.ts:30-98 + CORE/statementRealities.ts:123-169. Needs two of {same amount, same payee, "refund" words}; ambiguous ties are refused. Suggestion only; a person confirms. Well designed. Flaw: `RETURN_WORDS` includes bare "rev", "return", "failed" (CORE:11): "REV" appears in non-refund narrations. Low. **Keep**.

### I-043 Import history list
- `GET /batches` (importing.ts:174-205): last 50, hides batches touching accounts the viewer cannot see. `row_count` is rows in file, `imported_count` includes promoted. Low. **Keep**.

---

## Layer 6: the scan path (receipt/bill/payslip/statement reading)

All OCR runs in the browser (README). `POST /api/scan/suggest` receives only the few fields read (API/routes/scan.ts:1-12).

### I-044 Document classification
- CORE/documents/classify.ts:1-231 (read to line 120): weighted keyword rules with reasons; wrong guess is correctable. Status: Beta. Flaw: bank-statement keywords ("particulars", "value date") also score for passbooks/bills; the decision is keyword-only. Low-Medium. **Keep**.

### I-045 OCR digit repair
- CORE/documents/parse.ts:22-29 swaps O/o/D/Q/I/l/|/S/B/Z for digits inside tokens that are not mostly letters. `D->0` and `B->8`, `S->5` can turn real letters into numbers inside a mixed token such as "B2B" or an invoice id, though ids are masked first (maskNonMoney, 97-107). Low-Medium, unverified on real photos. **Keep**.

### I-046 Money / date extraction for documents
- parse.ts:48-125 (`parseMoneyToken`, `findMoney`), 191-236 (`findDates`: numeric dates day-first, then month-first if day-first is invalid; window now-15y..now+12y). A **fourth** amount parser and **third** date parser in the repo (I-058). Day/month swap is possible for `a<=12 && b<=12` only when day-first fails, which is correct for India. **Merge** into the shared parsers.

### I-047 Receipt reader
- CORE/documents/receipt.ts:90-376. Strengths: picks the total that **agrees with item sum/subtotal/tax/discount** (237-258) and reports a tally (`ok`/`mismatch`, 272-316). Flaws: without a labelled total the largest currency-marked amount on a page of <=30 lines is taken as the total (260-267) at 0.6 confidence; discount/round-off lines are located by words; an item row needs a decimal amount to count (184). The tally is the right idea and is exactly what the statement readers lack. Beta. **Keep**.

### I-048 Bill / payslip / policy / lease readers
- Not read in this audit. **Unknown.**

### I-049 Scan -> account/category/duplicate suggestion
- API/routes/scan.ts:41-204. Ranks accounts by last4/mode, picks category by rules then history `LIKE` on payee (103-114), finds same-amount transactions within `importDuplicateDays + 3` to **attach** the receipt instead of adding a second payment. `cutoff` uses UTC date (56). History `LIKE '%key%'` over-matches short keys (key >= 3 chars). Low-Medium. **Keep** (this is the part that prevents scan double counting).

### I-050 Scanned statement -> transactions
- CORE/documents/understand.ts:37-40 uses the **same `parsePdfStatementText`** (I-033) on OCR text and sets `tally: UNCHECKED` always; the parser has balances but does not use them for a check, although OCR is where digit misreads are likeliest (the comment on `verifyRunningBalance` says so, importing.ts:233-235). The draft shows only "N rows were read. Check them in the list" (WEB/components/scan/DraftForm.tsx:467-470): **no list is rendered** (grep: no row rendering in Scan.tsx/DraftForm.tsx). Then rows go to path A's `/api/import/commit` (WEB/lib/scan/drafts.ts:526-538) with description from OCR, so its content keys will not match a later CSV of the same month -> only the weak flagging (I-020) protects. **Critical** (OCR + sign guessing + no reconciliation + no visible rows).
- Verdict: **Remove** the "scan a statement into transactions" route until it reconciles, or restrict it to filing the document; keep photo -> receipt/bill/payslip.

---

## Cross-cutting duplicates and tests

### I-056 Two import UIs for one job
- WEB/pages/Import.tsx and WEB/pages/Onboarding.tsx each carry mapping, normalise, balance check and commit, with different strictness (Onboarding blocks on any row error and on balance mismatch, 317-330; Import warns only). **Merge** into one component.

### I-057 Two commit pipelines
- Path A (importing.ts route) vs path B (`commitStaged`): different dedupe keys (content vs `ext:`), different categorisation precedence (hints+rules vs file category locked), batch creation twice, transfer matching only in B. **Merge** onto `commitStaged` (path A's table becomes just another staged source).

### I-058 Four amount parsers, three-plus date parsers
- Amount: `parseMinor` (CORE/money.ts:196), `leniantMinor` (formats.ts:126, accepts European and strips all non-numerics, so a different notion of "valid"), `parseMoneyToken` (documents/parse.ts:48), `parseDecimal` (trades). Dates: `parseDate` (dates.ts:59), `qifDate` (formats.ts:193), `ofxDate` (448), `findDates` (documents/parse.ts:191), `DATE_AT_START` (formats.ts:824). The same text can parse differently depending on the door. **Merge** to one tested parser each.

### I-059 Test coverage (what exists)
- Core: no unit tests for `normalizeRows`, `detectHeaderRow`, `suggestMapping`, `parseDate`, `rowKeys`, `verifyRunningBalance` (no `importing.test.ts`; `packages/core/src/*.test.ts` listed). API: one plain commit test (3 rows, re-import skipped; api.test.ts:269-293), per-format happy paths (formats-backup.test.ts), PDF with 3 clean lines. Nothing tests: reversed order, Dr/Cr flag, merged date cells, wrapped narrations, card-statement signs, OFX opening balance, undo of a promoted pending row, category name collisions. Fixtures for receipts exist (documents/fixtures.receipts.ts) which is the model to copy for statements.

### I-060 Silent-corruption summary (the short list to fix first)
1. Dr/Cr flag column unsupported (I-008) - debit as income.
2. No sign control on main Import page for card statements (I-009) and card PDFs (I-033.4).
3. PDF parser drops wrapped rows and substitutes balance deltas (I-033.1-2).
4. OFX "create account" double counts (I-028).
5. Staged formats show no rows before commit (I-026); scanned statement likewise (I-050).
6. Category leaf-name collision and first-use kind (I-023).
7. Transfer auto-link excludes pairs from spend before confirmation (I-041).
8. Undo deletes promoted manual entries and user edits, no confirm (I-024).
9. Balance column discarded; no reconciliation anywhere after import (I-015).
10. Duplicates stay in the books until reviewed; 1-day window (I-020).

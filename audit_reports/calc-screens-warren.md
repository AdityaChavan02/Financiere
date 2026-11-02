# Calculation audit: numbers on screen and in Warren's answers

Scope: money handling in `apps/web/src` (sums, averages, conversions, rounding, percentages), the formatter and reader in
`packages/core/src/money.ts`, `apps/api/src/agent/slots.ts` (amounts said or typed), `apps/api/src/agent/data-questions.ts`,
`apps/api/src/transaction-summary-service.ts`, and the local answers in `apps/api/src/agent/local-intent.ts`.
Date: 02/11/2026. Database: `fin_audit_screens` on the dev container (own database, schema dropped per file).

Every `it.fails("F-W…")` states the correct behaviour and currently passes because the defect reproduces. Flip to `it` when fixed.
No product file was changed.

## Findings

| id | sev | where | rule | evidence (inputs, expected, got) | fix direction |
|---|---|---|---|---|---|
| F-W1 | S1 | `transaction-summary-service.ts:108,120-123`; `data-questions.ts:594-598` | `packages/core/src/definitions.ts` header and `flow-sql.ts`: spent = money out less refunds in expense categories | Groceries -2,000 and refund +500 (linked, `POST /api/refunds`). Home spent 1,500, budget 1,500. Warren "This month you spent ₹2,000.00 across 1 transaction." | Net refunds in the summary (use the same analytics lines as Home) |
| F-W2 | S2 | `transaction-summary-service.ts:57-59` | Home `totalSpentMinor` leaves out one-time purchases (in_analytics excludes `one_time`; HomeBlocks "left out ... on purpose") | Groceries -2,000 and one-time -300. Home spent 2,000. Warren "₹2,300.00 across 2 transactions." | Exclude `kind = 'one_time'` from spent, or say it separately |
| F-W3 | S1 | `transaction-summary-service.ts:83-86` | A split's parts carry the categories (`analytics_lines` reads parts; budget too) | Supermarket -1,000 split Groceries 600 / Household 400. Budget Groceries 600. Warren "₹1,000.00 under Groceries". The parent row carries Groceries after the split (checked in the database). | Count split parts by part category, not the parent row |
| F-W4 | S1 | `transaction-summary-service.ts` (no FX); `data-questions.ts:519-520` | Home converts a foreign payment with the stored rate (`to_home_minor`) | INR household, USD account -$100 on 01/11/2026, rate 83. Home spent ₹8,300.00. Warren "₹100.00". Summary sums cents of every currency as rupees. | Convert with the analytics home-currency line, or refuse to total mixed currencies |
| F-W5 | S1 | `apps/web/src/lib/money.ts:64-70` vs `packages/core/src/money.ts:14-59` | ISO 4217 decimals (core `EXPONENTS`) | OMR 12.345 shows "123.45"; VND 500000 shows "5000.00" in the amount box. Typing 500000 VND then blurring shows 5000.00 (text reset, stored value differs). Affects OMR, JOD, TND, VND, CLP, ISK, UGX (account currency is free text, `Accounts.tsx:466`). | Use `exponentOf` from core in `minorToInputText` |
| F-W6 | S2 | `apps/web/src/lib/money.ts:25` | same | Axis label `fmtCompact(12345,"OMR")` = "OMR 123" beside tooltip "OMR 12.345"; VND 500000 axis "₫5K" vs "₫500,000". Used in `charts.tsx:87`, `PlanRoadmap.tsx:850`, `PlanTemplates.tsx:601`. | Use `exponentOf` |
| F-W7 | S2 | `apps/web/src/lib/voice.ts:146-149,164-175`; `WarrenTurns.tsx:153` | Money shown in its own currency | Confirm card for a dollar payment shows "₹100.00" (describeInput has no currency). Needs a non-INR account. | Carry the account currency into the proposal and format with it |
| F-W8 | S2 | `apps/api/src/agent/slots.ts:54-56` | First amount in a sentence, not a quantity | "bought 2 kg onions for 80" reads ₹2 (expected ₹80); "2 litre milk 60" reads ₹2; "paid 5 kg" reads ₹5. `add_expense` (`runners.ts:136-150`) proposes the wrong amount. | Refuse a number followed by a unit word (kg, litre, bottle, pcs, x) |
| F-W9 | S2 | `slots.ts:85,88,91` | Spelled amount in the household currency | "five thousand" in JPY gives 500000 yen, not 5000. Digit path is right. Affects currencies with no paise (JPY, KRW, VND, CLP, ISK, UGX). | Scale by `exponentOf(currency)` |
| F-W10 | S2 | `data-questions.ts:359-360,664-675`; `transaction-summary-service.ts:108` | Money in is not spending | "which category has the most transactions this month": direction any. Reply "spending of ₹5,000.00: • Salary: ₹1,00,000.00 (2000%)". | Answer "top" for spending only, or split in and out |
| F-W11 | S2 | `data-questions.ts:519-520`; `local-intent.ts:28-34`; `Dashboard.tsx:564-569` | Amount in its currency's decimals | JPY total 5,000 reads "¥50". Same `/100` pattern in local answers and the dashboard KPI (not separately tested). | Use `exponentOf` |
| F-W12 | S2 | `data-questions.ts:564-575` | Account UI: "Leave out of net worth and reports" (`Accounts.tsx:530-533`); `wealth-service.ts:117` | Accounts 1,00,000 and a left-out 50,000 account: Warren "across 2 accounts you have ₹1,50,000.00". | Filter `excludeFromReports` in the balance total |
| F-W13 | S3 | `data-questions.ts:571-575` | Wording: a total is not "money you have" when it nets loans and cards | Bank 1,00,000 and home loan -50,00,000: "Across 2 accounts you have -₹49,00,000.00:". | Say "net of loans and cards" or split assets and debts |
| F-W14 | S2 | `data-questions.ts:636-637` | An average over a period under a month is not "a month" | "average spend in the last 2 weeks": total ₹10,000 in 8 payments; reply "about ₹10,000.00 a month". | Prorate to a month (x 30.44 / days) or drop "a month" |

Cross-view checks that agreed (plain tests passing):
- Home spent = budget spent for a plain month, and with a linked refund (1,500).
- Warren account balance = `/api/accounts` balance (49,876,544 paise).
- Home `oneTimeMinor` shows the one-time payment apart (300).
- Home converts USD at the stored rate (830,000 paise).
- Split budget line (600) and parts in both categories.
- INR amounts read correctly: "20,000", "2,00,000", "2 lakh", "1.5 lakh", "2k", "1.5k", "₹5000", "rs 450/-", "5 cr", spelled "five hundred and fifty" and "twenty five thousand".
- formatMoney to parseMinor round trip for 300 random rupee amounts (incl. paise).
- Period boundaries in Asia/Kolkata: this/last month, last quarter, financial year turning on 1 April, month names without a year, Monday weeks, yesterday, dated days.
- Warren's net worth comes from the same `report.dashboard` as the Dashboard (not re-tested here; reporting audit covers it).

Observations (not defects, not tested):
- `apps/web` Budgets and Dashboard use the browser's date (`new Date()`), not the household time zone. Only differs when the device is in another zone.
- `packages/core/src/money.ts:103-104` comment says MAX_MINOR is "about 9.2e15 in major units"; it is 9.0e13 rupees. Comment only.
- `slots.ts` `wordsToNumber` uses `in` on plain objects; "constructor" is treated as a unit word. No money effect (rejected by `n > 0`).
- `formatLocale`/`rupees` hard-code en-IN / en-US and ignore the household locale.
- Rounded percentages on the flow and donut charts can sum to 99 or 101; no screen claims they add to 100.

## Not covered
Tax, GST, TDS (class D); net-worth figures (reporting audit); statement import and OCR amounts; Hindi and Marathi number words beyond the paths that gave correct results; the future-dated balance question (open in CALC-AUDIT-STATUS); Budgets pace percentages beyond reading; Warren's `local-intent` `spent_on` path (same refund-blind sum as F-W1, read not tested).

## Test files
- `apps/api/test/audit-warren-spend.test.ts`: F-W1, F-W2, F-W3, F-W4 (database; 10 tests pass).
- `apps/api/test/audit-warren-amounts.test.ts`: F-W8 to F-W14 (pure; 18 tests pass).
- `apps/web/src/lib/audit-screens-money.test.ts`: F-W5, F-W6, F-W7 (12 tests pass).

Needs CA sign-off: none here (no tax rule is applied). The defect labels are this review's claims, each reproduced by a test; the expected figures follow the product's own definitions cited above.

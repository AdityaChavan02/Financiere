# Calculation audit, status 02/11/2026

## What happened
Six parallel reviewers were started on 01/11/2026 (ledger and balances; net worth, reports and budgets; loans, plan and
goals; investments; tax and business books; screen maths and Warren). All six stopped when the weekly usage limit was
reached (it resets at 12:30 IST). None of them wrote its findings report, so `audit_reports/calc-*.md` do not exist yet.
What they did save is test files, which are reviewed below. Nothing was fixed by the reviewers; they were told not to
change existing files.

## Test files saved by the reviewers, and what was run
| File | Status |
|---|---|
| `packages/core/src/audit-loans-emi.test.ts` | Run: 3 of 4 tests pass. One fails (see F-P1) |
| `packages/core/src/audit-loans-prepay-rate.test.ts` | Run: 7 pass |
| `packages/core/src/audit-loans-rounding.test.ts` | Run: 3 pass |
| `packages/core/src/audit-plan.test.ts` | Run: 12 pass |
| `packages/core/src/audit-tax-core.test.ts` | Run: 25 pass |
| `packages/core/src/audit-loans-probe.test.ts` | Exploration file; 1 pass |
| `packages/core/src/audit-loans-*`, `audit-tax-core` | see above |
| `apps/api/test/audit-ledger-balances.test.ts`, `audit-reporting-networth.test.ts`, `audit-investments-api.test.ts`, `audit-tax-books.test.ts`, `audit-loans-plan-bills.test.ts` | Run on separate databases; results recorded in the section below |
| `apps/api/test/audit-reporting-scratch.test.ts`, `audit-warren-explore.test.ts`, `packages/core/src/audit-investments-core.test.ts`, `apps/api/test/audit-investments-core.test.ts` | Exploration files, not finished; not counted |

## Findings so far

### F-P1 (S3): level instalment is one paisa off the exact half-up value at extreme inputs
- **Where:** `packages/core/src/loans.ts`, `levelPayment` (growth is computed in fixed point and rounded at every step;
  the monthly rate itself is an approximation).
- **Evidence:** exact integer arithmetic (`scratchpad/emi-exact.mjs`) gives the reference values the test expects; the
  product is one paisa low:
  - P ₹7,65,43,21,098 at 100% a year, 1 month: product 8292181189, exact 8292181190
  - same, 720 months: product 637860091, exact 637860092
  - P ₹10,00,00,00,00,00,000 at 0.01% a year: 2, 3 and 12 months each one paisa low
- **Scope:** only at very large principals and very high or very low rates. The published example (₹10 lakh at 9% for
  240 months, 8,997.26 a month) and the 3,000-case grid of ordinary loans agree with the exact value.
- **Why not fixed yet:** changing how the instalment is rounded would move instalments that households have already seen.
  Needs the owner's yes after the change is shown on real loans.

## Not yet covered
Net worth and reporting, budgets, investments, tax and business books, screen maths and Warren, and the full ledger
integrity check on the database were not finished by the reviewers. They are to be run after the limit resets.

## Results of the saved database audit tests (run 02/11/2026)
Each file ran on its own database. A test marked `it.fails("F-…")` states the correct behaviour of a defect; it passes
while the defect still reproduces, and it must be flipped to `it` when the defect is fixed.

| File | Tests | Known defects reproduced (`it.fails`) |
|---|---|---|
| `audit-ledger-balances.test.ts` | 21 pass | F-L1, F-L1b, F-L2, F-L2b, F-L3, F-L4, F-L5, F-L6, F-L7 (9) |
| `audit-reporting-networth.test.ts` | 19 pass | F-R1, F-R2 (2) |
| `audit-investments-api.test.ts` | 8 pass | F-I1, F-I2, F-I4, F-I5 (4). F-I9 no longer reproduces and is now a normal test |
| `audit-tax-books.test.ts` | 13 pass | F-T5, F-T6, F-T7 (3) |
| `audit-loans-plan-bills.test.ts` | 6 pass | F-P1 (two tests), F-B1, F-P2, F-L1 (4) |
| `packages/core/src/audit-loans-*`, `audit-plan`, `audit-tax-core` | 53 pass | F-P1 (one paisa, see above) |

What the runs also showed, fixed in the test files (not product defects):
- the ledger file hit the sign-up limit of ten a minute per app, so the transfer and reconciliation blocks now start a
  fresh app per test;
- the ledger file imported no `beforeEach`.

## Caveat
These defect labels are the reviewers' own claims. Each one needs an expert decision before a fix: some may be intended
behaviour (for example whether a future-dated payment belongs in today's balance). No product code was changed for them
yet. The number above is "reproduced by a test", not "confirmed wrong by an accountant".

## Still to do
Budgets, the screen and Warren numbers (the reviewer for these stopped at the limit before writing a test), the
investments core file, and the database ledger check.

## Budgets, home and reports (reviewer report, 02/11/2026)
Tests: `apps/api/test/audit-budgets-*.test.ts` (33 tests, all green; defects are `it.fails`). Full report: `audit_reports/calc-budgets.md`.
Reproduced by a test, not yet decided. Items marked OWNER DECISION change a figure the household already sees.

| ID | Sev | Where | What the test shows | Decision |
|---|---|---|---|---|
| F-B1 | S1 | `routes/home.ts:275-277` | Left to spend ignores bills to pay outside a budget; the screen says it subtracts them. 316.55 expected, 356.55 shown | OWNER DECISION: an existing test enshrines the current figure |
| F-B4 | S1 | `budget-service.ts:113`, `due-service.ts:55` | A suggested, unconfirmed match counts as spent and as a bill to pay. 0.00 shown, 50.00 expected | fix once the match is confirmed |
| F-B2 | S2 | `due-service.ts:70`, `home.ts:216` | Overdue ignores the grace days that recurring uses | fix |
| F-B3 | S2 | `home.ts:216-227`, `:339` | Projected balance excludes overdue bills; lowest point includes them | fix |
| F-B5 / F-B5b | S2 | `budget-service.ts:111-120`, `home.ts:94-120`, `routes/reports.ts:209,224` | A row dated tomorrow is in budget spending but not in total spent or cash flow | fix |
| F-B7 | S3 | `routes/budgets.ts:117` | Copy with overwrite does not replace next month's income | fix |
| F-B8 | S3 | `budget-service.ts:174`, `routes/budgets.ts:186` | "Usually about X a month" averages only months with spending | OWNER DECISION: wording |
| F-B9 | S3 | `Dashboard.tsx:93,202,205` | 19.997% saving rate reads "20%" but is not marked at target | fix |
| F-B10 | S3 | `Dashboard.tsx:344` | Three equal slices read 33/33/33 = 99% | fix |

Not covered by this reviewer: linked refunds, multiple currencies, splits, insight thresholds, fiscal-year and net-worth reports, non-default time zones.

## Ledger database check (read-only, 02/11/2026): `audit_reports/calc-ledger-db.md`
- Stored totals match the transactions on all 16 accounts; no orphan rows; transfers net to zero (77 pairs).
- Balances differ from opening plus transactions on 2 accounts, by design (a property valuation and holdings).
- 1,464 non-transfer rows have no category.
- **The same statements were imported into two households.** 471 transactions match between household 1 and household 5 on account-independent amount and date. This is not a leak between people, but if both households are yours, the figures are counted twice when combined. Deleting either copy needs your yes.
- The 27,142.41 gap against the statement: 16,961.41 is the uncovered period from 02/04/2026 to 31/08/2026; 10,181.00 is a date mismatch (the books are compared at 17/10 against a statement closing on 14/10).

## Stray file
`/tmp/dbg.txt` was created by mistake by the budgets reviewer. It is outside the repo and empty. Deleting it needs your yes.

## Screen maths and Warren's numbers (reviewer report, 02/11/2026)
Tests: `apps/api/test/audit-warren-spend.test.ts`, `apps/api/test/audit-warren-amounts.test.ts`, `apps/web/src/lib/audit-screens-money.test.ts` (40 tests, green; defects are `it.fails`). Full report: `audit_reports/calc-screens-warren.md`.
Warren agrees with Home and the budgets on a plain month, and the INR amount reading is right (20,000; 2,00,000; 2 lakh; 1.5k; 5 cr; Rs 450/-). Dates and periods in Asia/Kolkata are right.

| ID | Sev | Where | What the test shows | Decision |
|---|---|---|---|---|
| F-W1 | S1 | `transaction-summary-service.ts:108,120-123` | Warren's "spent" ignores a linked refund: 2,000 shown, 1,500 on Home and in budgets | fix |
| F-W3 | S1 | `transaction-summary-service.ts:83-86` | A split bill: Warren says 1,000 under Groceries; the budget has 600 | fix |
| F-W4 | S1 | Warren and Home | A USD 100 payment at 83: Home 8,300; Warren 100 (summed as rupees) | fix |
| F-W5 | S1 | `web/src/lib/money.ts:64-70`, `packages/core/src/money.ts:14-59` | Amount box wrong for OMR, JOD, TND, VND, CLP, ISK, UGX: OMR 12.345 shows 123.45 | fix |
| F-W2 | S2 | Warren spend | One-time purchases counted: 2,300 shown, 2,000 on Home | fix |
| F-W6 | S2 | `money.ts:25` | Chart axis labels 10–100 times off for those currencies | fix |
| F-W7 | S2 | `voice.ts:146-149,164`, `WarrenTurns.tsx:153` | Confirm card always says Rs, whatever the currency | fix |
| F-W8 | S2 | `slots.ts:54-56` | "bought 2 kg onions for 80" reads 2 | fix |
| F-W9 | S2 | `slots.ts:85,88,91` | Spelled amounts ×100 for zero-decimal currencies: "five thousand" JPY becomes 500,000 | fix |
| F-W10 | S2 | `data-questions.ts:664-675` | "Which category has most transactions" lists Salary at 2000% of spending | fix |
| F-W11 | S2 | `data-questions.ts:519-520`, `local-intent.ts:28-34`, `Dashboard.tsx:564-569` | JPY totals divided by 100 | fix |
| F-W12 | S2 | `Accounts.tsx:530-533`, `data-questions.ts:564-575` | All-accounts balance includes accounts left out of net worth | OWNER DECISION: which total is the one |
| F-W14 | S2 | `data-questions.ts:636-637` | "About Rs 10,000 a month" from two weeks of data | fix: state the period |
| F-W13 | S3 | Warren wording | A negative total reads "you have -Rs 49,00,000" | wording |

Not covered by this reviewer: tax and GST figures, net-worth figures (see the reporting audit), statement and OCR amounts, Hindi and Marathi beyond the cases read.

## Overall state
Four reviewers finished with findings (ledger, budgets, screens and Warren, plus the earlier partial ones). About 40 known-defect expectations now reproduce; each is a claim by a reviewer, not yet confirmed by an expert. Several are S1, and they all need fixing in a separate, tested change. No product code has changed in this audit.

## Fix round, 02/11/2026 (second)
Fixed, with their known-defect tests flipped to passing: F-W1, F-W2, F-W5, F-W6, F-W7, F-W8, F-W9, F-W10, F-W11, F-W12,
F-W13, F-W14, F-B2, F-B3, F-B4, F-B5, F-B5b, F-B7, F-B8.

Decided, not changed: F-B1. Left to spend keeps the figure that the existing home test documents (bills with no budget are
reported beside it, not taken off). The screen copy now says so. The owner can reverse this in one line of
`apps/api/src/routes/home.ts` if the other reading is wanted.

Still open:
- F-W3: a split bill counts its whole amount under the parent's category in Warren. Needs the category filter to sum the
  split parts; a change to every summary query, to be tested on its own.
- F-W4: foreign-currency payments are added to Warren's totals as rupees. Needs a per-row conversion with the rate Home
  uses (per-currency totals, converted once at the rate).
- Audit areas not yet worked on: ledger integrity (F-L1 to F-L7), net worth (F-R1, F-R2), investments (F-I1 to F-I5),
  tax and business books (F-T5 to F-T7), loans and plan (F-P1 to F-P2). Each needs a decision or its own change.
- Two statement-related items for the owner: the 27,142.41 gap against the last statement (see calc-ledger-db.md) and the
  same statements imported into two households (471 matching transactions).

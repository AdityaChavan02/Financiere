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

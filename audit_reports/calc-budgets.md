# Calculation audit: budgets, home overview, category totals, cash flow, savings rate

Date of audit: 02/11/2026. Auditor: calculation review (chartered-accountant reading, second implementation).
Database used: `fin_audit_budgets` (own database). Nothing was modified outside the test files below.

## Files

- `apps/api/test/audit-budgets-home.test.ts`: hand-worked left to spend, bills to pay, grace, coming up, one-screen consistency (9 tests).
- `apps/api/test/audit-budgets-plan.test.ts`: carry-forward, copy to next month, typical spend, bills set aside against a budget (8 tests).
- `apps/api/test/audit-budgets-random.test.ts`: seeded random household (fixed seed 20261102, 160 rows), reconciled to a second reading of the rules applied to the stored rows (5 tests).
- `apps/api/test/audit-budgets-core.test.ts`: pure maths in `packages/core`, seeded random histories against a closed form (11 tests).

All 33 tests pass. Defect markers are `it.fails("F-B…")`. With `AUDIT_SHOW=1` they run as plain tests and show the real failure.

## Rules used (second reading)

- Spent: money out, less credits in an expense category. Transfers, excluded rows, money in and credits in income or transfer categories are not spent.
- Money in: credits in an income category or with no category.
- A budget holds spending in its own category and in sub-categories without their own budget (nearest budgeted ancestor). Other spending is outside the budgets; a debit with no category is also "uncategorised".
- Left to spend (budget basis) = budgets + carried in − spent in budgets − spending outside them − bills to pay, each bill counted once.
- Carry: unused money carries forward, overspending does not become debt (carry never below zero).
- Overdue: a bill is overdue only after its due date plus grace days (recurring screen rule).

## Findings

| id | sev | where | rule | evidence (inputs, expected, got) | test |
|---|---|---|---|---|---|
| F-B1 | S1 | `apps/api/src/routes/home.ts:275-277` (leftToSpend), `:319` (otherBillsToPay); copy `apps/web/src/components/home/HomeBlocks.tsx:131` | Left to spend deducts bills to pay | Budget Rs 500.00, spent Rs 123.45 in budget and Rs 20.00 uncategorised, bill Rs 40.00 due today with no category. Expected Rs 316.55, got Rs 356.55. The screen says "after ... the bills still to pay" but the figure does not deduct bills outside a budget. The existing `apps/api/test/home.test.ts:137-139` asserts the current figure; owner decision needed. | audit-budgets-home, F-B1 |
| F-B2 | S2 | `apps/api/src/due-service.ts:70`, `routes/home.ts:216`; rule in `apps/api/src/recurring-service.ts:93` | Overdue only after due + grace days | Bill Rs 10.00 due yesterday, grace 3 days. Expected overdue 0 on both screens; home shows 1, recurring summary 0. | audit-budgets-home, F-B2 |
| F-B3 | S2 | `routes/home.ts:216-227` (overdue skipped from windows, kept in moves), `:339` (projected) | Projected balance = end of the same running balance as lowest point | Bank Rs 9,856.55; overdue Rs 10.00 and Rs 40.00 due today. Lowest Rs 9,806.55 on today; projected Rs 9,816.55. Projected cannot sit above the lowest point of the same moves. | audit-budgets-home, F-B3 |
| F-B4 | S1 | `apps/api/src/budget-service.ts:113`, `apps/api/src/due-service.ts:55` (only confirmed allocations excluded); comment `routes/home.ts:218` | Each term counted once | Bill Rs 50.00 due today, paid by a Rs 50.00 debit already in spent, match suggested not confirmed. Budget Rs 100.00: expected free Rs 50.00, got Rs 0.00 (paid money taken twice). Passes once confirmed. The code comment says the money "still counts as owed"; that is a design choice that double counts, so owner decision needed. | audit-budgets-plan, F-B4 |
| F-B5 | S2 | budgets count the whole month (`budget-service.ts:111-120`), home "everything spent" counts to today (`routes/home.ts:94-120`) | A subset cannot exceed its total on one screen | Groceries Rs 30.00 dated tomorrow. Spent in budgets Rs 153.45, everything spent Rs 143.45. | audit-budgets-home, F-B5 |
| F-B5b | S2 | category parts to month end (`routes/reports.ts:224`); cash-flow expense to today (`routes/reports.ts:209`) | Category parts add up to money out in the cash flow | Same row. Dashboard cash-flow expense Rs 0.00, category parts Rs 25.00. | audit-budgets-random, F-B5b |
| F-B7 | S3 | `apps/api/src/routes/budgets.ts:117` (`ON CONFLICT DO NOTHING`); comment `:100` | Copy never overwrites unless asked | Next month income Rs 2,500.00; copy from Rs 3,000.00 with overwrite. Expected Rs 3,000.00, got Rs 2,500.00. Budget amounts honour `overwrite`; income does not. | audit-budgets-plan, F-B7 |
| F-B8 | S3 | `apps/api/src/budget-service.ts:174` (filter `v > 0`), `apps/api/src/routes/budgets.ts:186` (`length >= 2`); shown `apps/web/src/pages/Budgets.tsx:669` ("usually about") | Typical month = median of the six months before, zeros included (comment at `budget-service.ts:170`) | Rs 50.00 spent in 2 of 6 months. Median of six is Rs 0.00; app suggests "usually about Rs 50.00 a month". Estimate wording; product choice needs owner sign-off. | audit-budgets-plan, F-B8 |
| F-B9 | S3 | `apps/web/src/pages/Dashboard.tsx:93` (floor to 0.1), `:202` (`toFixed(0)`), `:205` (threshold on floored value) | One rounding rule for the saving rate | Saved Rs 59.99 of Rs 300.00 (19.997%). Tile reads "20%" but is not marked at target (19.9 < 20). `savingRatePct` in core gives 19. Arithmetic only; not run in the web app. | none (web) |
| F-B10 | S3 | `apps/web/src/pages/Dashboard.tsx:344` (`Math.round` per slice) | Percentages add to 100 | Three equal slices read 33%, 33%, 33% = 99%. Arithmetic only. | none (web) |

## Proved correct (independent reading)

- Carry-forward equals the closed form (Lindley recursion, with the starting carry) on 2,000 seeded random histories; hand case Rs 1,000 budget, Rs 400 spent, then Rs 1,000 budget and Rs 1,500 spent gives Rs 100 carried; overspend gives Rs 0, not debt.
- Attribution of spend to nearest budgeted category: every paisa lands once, exact owners, on 500 random category trees.
- Budget line spent per category, unbudgeted and uncategorised totals: equal the second reading on 160 random stored rows (transfers and excluded rows removed).
- Cash flow income and expense for a past month, and category parts summing to money out: equal.
- Home left to spend (budget basis, no bills) equals budgets less spending outside them; hand case Rs 500.00 − Rs 123.45 − Rs 20.00 = Rs 356.55.
- Copy of budget amounts is exact; a plain copy keeps an edited amount; overwrite replaces budget amounts.
- Suggested daily amount: Rs 900.00 with 3 days left = Rs 300.00 a day; leap day 28/02/2028 counts 2 days.
- Median function itself; months across year end and February; kept and saving rate hand case (Rs 1,000.00 income, Rs 800.00 spent, Rs 100.00 invested = 30%).

## Not covered

- Refunds linked to purchases (`refund_links`), foreign-currency accounts, splits, income-basis left to spend.
- Insights thresholds (`insights-service.ts`), fiscal-year report, net-worth history, budget ratio display on the Budgets screen.
- Time zones other than the default household zone; only the default was used.
- Web components were not run; F-B9 and F-B10 are arithmetic from the source.

## Observation for the categorisation review (not a finding here)

In the random run, the app's own model assigned uncategorised credits (for example one of Rs 1,326.00) to the "Transfer" category (kind transfer), so they left money in. Whether that is right belongs to the categorisation audit.

## Owner decisions needed

1. F-B1: should bills to pay outside any budget come off left to spend? The screen text says yes; the test in `home.test.ts` says no.
2. F-B4: a pending match should count once (spent), or as owed until confirmed (current, double counts)?
3. F-B8: should a typical month include months with nothing spent?

# Calculation audit, 2026-10-21

Read as a chartered accountant would: is every figure derived from the right records by the right rule, does it
add up across screens, and would it survive a tie-out against the bank statement.

## How it was checked

1. **Every formula read** in `packages/core` (budgets, loans, goals, investments, currency, invoices, plan,
   property, recurring) and every database query that feeds a screen (`apps/api/src/routes/*`, services).
2. **A hand-worked household** (`apps/api/test/ca-worked-example.test.ts`): accounts in two currencies, budgets on
   nested categories, a split bill, a card payment, a refund linked to its purchase, a dollar purchase at a set rate,
   a bill still to pay, money in and out without a category. Every figure is worked out in the test's comments
   first, then compared with the app. It runs with every test run, so a regression cannot pass unnoticed.
3. **Tie-out on real data** (demo household, port 3300): seven account balances, this month's money in, out and
   kept, the budget split, left to spend, uncategorised spending, six months of reports and net worth, each
   recomputed straight from the transactions table without the app's own views. **26 of 26 agree.**

## Errors found and fixed

| # | Where | What was wrong | Effect | Fix |
|---|---|---|---|---|
| 1 | Every total of money in and out (home, budgets, reports, insights, plan, goals) | A foreign-currency account's amounts were added as if they were rupees | US$50 counted as Rs 50 | Converted at the rate of the day, or left out when no rate exists (migration 030) |
| 2 | Net worth | A credit card paid more than was spent counted as debt | Net worth Rs 9,000 low in the worked example | The sign of the balance decides |
| 3 | Left to spend (with budgets) | Spending with no category was not taken off | Demo household showed Rs 21,306 left; real figure Rs 128 | Uncategorised spending is subtracted (owner's decision) |
| 4 | Budgets | Money coming in without a category cancelled uncategorised spending | Uncategorised spending understated | Only money going out counts as spending |
| 5 | Budgets | A refund larger than the month's purchases in a sub-category was dropped | Parent budget overstated | Netted across the tree, then shown no lower than zero |
| 6 | Capital gains | A sale using several lots split its gain short/long by units, ignoring each lot's cost | 150 long + 50 short shown as 100 + 100 | Each lot's proceeds less its own cost |
| 7 | Capital gains | Long-term judged by 365 days | A sale on day 366 of a leap year marked long-term | "More than 12 (24) months" by the calendar |
| 8 | Investment return (XIRR) | A fee inside the account counted as money paid out to the investor | Annual return overstated | Fees stay inside the account's value |
| 9 | GST | Rates offered stopped at 28%; 40% missing | Invoices after 22 Sep 2025 could not use the new slab | GST 2.0 rates offered; old rates kept for older invoices |

## Rules worth knowing (correct, but a reader should be told)

- **Spent includes investments and loan instalments.** "Kept" adds investments back, but a loan instalment's
  principal (which reduces a debt) is still counted as spent, so "kept" is conservative.
- **A refund linked to its purchase reduces that purchase**, in its month and category, and is not income.
  An unlinked refund counts as money received.
- **Foreign amounts** use the rate on the day of the transaction, or the latest earlier rate within the
  household's look-back (30 days by default). With no rate the amount is left out; net worth says how many
  accounts were left out, the monthly totals do not say so yet (open item).
- **Capital gains are indicative**: first-in-first-out, 12 months for listed shares and equity funds, 24 for
  the rest. Grandfathering (31 Jan 2018 values) and the special rules for debt funds bought after 1 Apr 2023
  are not applied; a tax return needs a CA's review.
- **Plan projections are estimates** from the assumptions shown (inflation, returns, step-up).

## Status of each part, as used in the user guide

| Status | Parts |
|---|---|
| Complete (green) | Accounts and balances; transactions, splits, transfers and refunds; statement import; categories and rules; budgets; home overview; reports and net worth; bills and recurring payments; goals and savings pots; exchange rates; documents and family records; security, backup and settings |
| Works, with limits (yellow) | Investments (prices entered or from trades; gains indicative); plan and projections (estimates); properties and holdings (values as entered); insights; assistant (built-in answers, a model is optional) |
| Beta (under development) | Business books (invoices, GST, ledgers); scan a document (on-device reading); board; assistant memories; guided onboarding; the Windows installer |

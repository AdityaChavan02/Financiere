# Sure audit 005 — budgets, rollover, allocation moves

## budget.rb (555), budget_category.rb (485), budget/rollover_calculator.rb (194), budget_share.rb → `budgets`, `budget_rollover`, `budget_months`
- **Why**: a monthly plan: what each category may spend, what is left, and (envelope-style) letting
  unused money carry into next month. Also planning against expected income.
- **How (Sure)**:
  - `budgets` is one row per family/month (and per user for private budgets) with `budgeted_spending`
    (total) and `expected_income`; `budget_categories` holds each category's amount plus
    `rollover_enabled` and a *stored* `rolled_over_amount`.
  - The rollover calculator recomputes the whole chain from the first relevant month under an advisory
    lock whenever something changes: carry = max(0, budgeted + incoming − actual), subtracting
    ring-fenced children (sub-categories with their own budget).
  - Sub-categories either inherit the parent's budget or are ring-fenced; the parent's budgeted
    amount is kept in sync with its children.
  - `move_allocation!` shifts budget between categories; `bills_reserved` sets recurring bills aside;
    `suggested_daily_spending`, `avg/median_monthly_expense` guide the user.
  - `BudgetShare` lets one user's private budget be read or edited by another.
- **Financer**:
  - Carry-in is **derived on read**, never stored: `carryForward` over the months since the category's
    `from_month`. No chain to recompute, no stale value, no lock; the cost is a bounded read of the
    months in range.
  - A payment is attributed to the **nearest budgeted ancestor** (`attributeSpend`, loop-safe). A parent
    therefore excludes children that have their own budget, and a parent's budget is *its own* amount
    (Sure folds ring-fenced children into the parent total; the visible result per category is the same).
  - Net spend per category per month counts refunds against it and never reads below zero.
  - Bills reserved: unpaid recurring bills due this month are set against their category, giving
    "free" = left − unpaid bills, and the status turns to over when money is already spoken for.
  - Also added: expected income and "not yet planned", copy-from-last-month (never overwrites), move
    between categories (refuses more than is budgeted), typical month (median of six) and a suggested
    daily amount for the month in progress.
- **Not carried over (and why)**:
  - Per-user private budgets and budget shares: they depend on account-level sharing (access step),
    where per-user visibility of accounts and spending is built; adding them first would be wrong.
  - Stored `rolled_over_amount` and its recompute job: replaced by derivation, as above.

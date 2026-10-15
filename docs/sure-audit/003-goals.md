# Sure audit 003 — goals and pledges

## app/models/goal.rb (1,427 lines), goal_account.rb → `goals`, `goal_accounts` (migration 009)
- **Why**: "I am saving 3 lakh for a trip by December". A goal has no money of its own; it is a *claim*
  on balances that already exist in accounts, and the product has to answer: how much of that account
  counts towards this goal when several goals share it?
- **How (Sure)**:
  - `goals` (family, name, target, currency, target_date, `kind` one_off|maintained, AASM `state`
    active/paused/completed/archived, `progress_basis`, `consumed_amount`, `completed_amount` snapshot,
    `target_mode` fixed|months_of_expenses + `target_months`).
  - `goal_accounts` links goal to account with `allocated_amount` (a fixed earmark) or NULL ("the whole
    account").
  - `backing_share_for`: a fixed earmark gets itself, scaled down pro rata if the account's earmarks
    exceed its balance; an unallocated link gets the balance minus everyone else's earmarks.
  - A whole-account claim is exclusive among non-released goals, enforced by a Postgres advisory lock
    keyed on the account plus a validation (not a constraint).
  - `pace` = net movement into the linked accounts over 90 days / 3; `status` is on_track when the
    amount needed per month is at most the pace; progress is capped at 99% until actually reached.
  - `consume!` moves money from "set aside" to "used" (refusals: non_positive, maintained, not_active,
    exceeds_target, exceeds_earmark).
  - Pledges: "I will move X to this goal" (kind transfer|manual_save), 7-day window, matched to an
    inflow within ±5 days and within 0.50 or 1% of the amount.
- **Financer**:
  - Same model and the same maths, as pure functions in `packages/core/src/goals.ts` (bigint, tested):
    `backingShare` floors the pro-rata share so shares never sum above the balance; the 99% cap,
    pace and status match.
  - Whole-account exclusivity uses the same advisory-lock idea (`pg_advisory_xact_lock` per account) and
    returns a 409 naming the goal that holds it, so the message is actionable.
  - Completed goals store a snapshot (`completed_minor`) so later spending from the account cannot
    rewrite history; archived and completed goals release their claims; coming back (`unarchive`,
    `reopen`) is re-checked for clashes.
  - Pledge uniqueness is in the database (`goal_pledges_open`, `goal_pledges_tx`): a double click cannot
    create two identical pledges and a deposit cannot settle two pledges.
  - Goals can only be funded from bank, cash and investment accounts in the goal's currency; a goal
    total across currencies is never added up.
  - Months-of-expenses targets use the median of the last six complete months of spending from the
    shared `analytics_lines` view.
- **Not carried over (and why)**:
  - `progress_basis = contributions` is stored but behaves like `balance`: Sure subtracts market gains
    recorded per balance; Financer has no per-day market flows until the investments step.
  - Whole-account-claim history across restores beyond the clash check.
  - Donut-segment and projection chart payloads: the UI uses a progress bar; a projection chart arrives
    with the reports work.

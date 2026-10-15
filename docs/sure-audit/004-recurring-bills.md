# Sure audit 004 — recurring transactions, bills, subscriptions

## recurring_transaction.rb (815), recurrence_rule.rb, recurring_occurrence.rb, recurring_allocation.rb, recurring_transaction/* → `recurring_series`, `recurring_occurrences`, `recurring_allocations`, `recurring_rejections`, `recurring_price_changes`
- **Why**: bills, subscriptions, EMIs and salary repeat. People want "what is due, what did I miss,
  what do my subscriptions cost" without re-entering anything, and the app should notice when a price
  goes up.
- **How (Sure)**:
  - A series row carries amount, `amount_strategy` fixed|average|last, tolerance %, `bill_type`
    bill|subscription|installment|income, weekend adjustment, end mode, autopay, payment URL,
    notify/grace days, trial and cancelled dates, `manual` vs detected, status suggested|active|
    paused|cancelled|ended. Schedules are `recurrence_rules` (frequency + day-of-month or weekday +
    ordinal + month + interval) with presets (monthly, weekly, biweekly, semimonthly, quarterly,
    semiannual, annual, custom interval).
  - Occurrences (`scheduled|paid|skipped|missed`) are generated ahead of time; state shown to the
    user (upcoming / due / overdue) is *derived* from the date, the grace and notify windows and any
    snooze.
  - Allocations tie a transaction to an occurrence (confirmed or suggested; partial payments allowed;
    `match_confidence`, `match_signals`); rejections remember "not this one".
  - `Identifier` scans 3 months of entries for patterns (≥3 occurrences, amounts within 7.5%), creates
    *suggested* series, refreshes manual ones; `PriceChangeDetector` records a price change when a
    confirmed payment differs from the expected amount.
- **Financer**:
  - Pure scheduling/matching/detection in `packages/core/src/recurring.ts` (tested): schedules produce
    exact dates (31st → last day of short months, last-day-of-month, biweekly from an anchor, quarterly
    on the anchor's months, weekend shift before/after while keeping the original date), and refuse an
    incomplete schedule loudly.
  - Matching scores date proximity, amount closeness and payee/merchant agreement; ≥ 0.8 confirms
    automatically, 0.5–0.8 is only *suggested*, and a payee/merchant agreement is needed to confirm.
    A rejected pair is remembered and never offered again. One transaction can pay only one due date
    (unique index).
  - Detection needs 3 occurrences (2 for annual), a consistent cadence, and amounts within the band;
    suggested series start tracking *after* the last real payment, so no fake overdue history.
  - A manually added bill starts at its creation date minus the late window, for the same reason.
  - Price changes are only recorded for fixed series and at 1% or more, then the expected amount moves.
  - Derived state, grace/notify windows and snooze match Sure. Reopening an occurrence removes its
    allocations and decrements the count. A person can always mark paid, skip or snooze.
  - A daily `recurring.maintain` job keeps every household current and re-queues itself; opening the
    Bills page also runs it for that household.
  - Schedule storage is flat columns (frequency, day, weekday, month, every, unit, anchor) rather than
    child rule rows: every preset Sure offers is expressible, and a schedule is one row to read.
- **Not carried over (and why)**:
  - Multiple rules per series beyond semimonthly (custom "1st Monday and 3rd Friday"): rare; the flat
    columns can grow `weekday_ordinal` if needed.
  - Holiday calendars for weekend adjustment: region data; weekend-only for now.
  - AI setup suggester and paycheck planner: arrive with the assistant step.
  - Transfer-type recurring series (account to account): needs the transfer auto-match step.
  - Bills feed from providers and subscription billing sync: connector phase.

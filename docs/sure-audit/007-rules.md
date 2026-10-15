# Sure audit 007 — rules, conditions, actions, run history

## rule.rb (264), rule/condition.rb, rule/action.rb, rule/runner.rb (194), rule/condition_filter/*, rule/action_executor/*, rule_run.rb → `rules` (v2 columns), `rule_runs`, `transactions.locked_attrs`
- **Why**: stop re-categorising the same payees by hand, and make the product learn the household's
  conventions.
- **How (Sure)**:
  - A rule has `position`, `active`, `effective_date`, `stop_processing`, many conditions (one level of
    compound AND/OR groups, nested compound forbidden) and many actions (no duplicates).
  - Condition filters: name, amount (absolute), type (income/expense/transfer), merchant, category,
    tag, details, notes, account. Actions: set category, tags, merchant, name, investment label, exclude,
    set as transfer/payment, email, plus AI auto-categorise / auto-detect merchants.
  - The runner executes rules in order under an advisory lock; each action "claims" attributes so a
    lower rule cannot overwrite what a higher one set; `stop_processing` removes matched transactions
    from later rules; attribute locks (`locked_attributes`) protect manual edits unless
    `ignore_attribute_locks`; every execution writes a `rule_run` (queued/processed/modified, status).
- **Financer**:
  - The engine is pure (`packages/core/src/ruleEngine.ts`): the same ordered-claims semantics, a
    tree validated for depth and size, regex patterns passed through the existing ReDoS guard, an empty
    rule matches nothing (never everything), and a later rule sees what an earlier one added.
  - Locks are **per attribute** (`category, tags, merchant, payee, excluded, kind`), set whenever a
    person edits that field, so editing a note does not stop a rule re-categorising.
  - Runs: preview ("what would this change", no writes), run one rule (still honouring the rules
    above it), run all in order, and a history of runs with matched and changed counts. A hand-run
    always leaves a trace, even when nothing matched.
  - New transactions and imports are processed by the same engine; imports also run the rest of the
    actions (tags, merchants, exclusions) after the batch commits.
  - The earlier one-field rule format still works and is stored as a one-condition, one-action rule, so
    existing clients and rules keep working (migration back-filled them).
  - "Always put this payee in that category" creates a rule from a payee and can apply it at once.
  - Reordering matters (first to set an attribute wins) and is an explicit endpoint with up/down
    controls in the UI (keyboard friendly) rather than drag only.
- **Not carried over (and why)**:
  - Email notification action: no mail service in a private install yet.
  - Auto-categorise and auto-detect-merchant via AI: arrive with the assistant step.
  - Investment activity label and "set as transfer or payment" actions: investments and the transfer
    action surface land with the investments step (transfers themselves are matched automatically).
  - Asynchronous action jobs and pending-job counters: the engine is fast enough to run inline (a
    household's whole history is processed in chunks of 2,000).

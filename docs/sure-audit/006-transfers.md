# Sure audit 006 — transfers and auto-matching

## transfer.rb (228), transfer/creator.rb, family/auto_transfer_matchable.rb (381), rejected_transfer.rb → `transfers`, `rejected_transfers`
- **Why**: moving money between your own accounts is not income or spending. Bank exports show it
  as two unrelated rows, so the app has to pair them, and let a person undo a wrong pairing for good.
- **How (Sure)**:
  - `transfers(inflow_transaction_id, outflow_transaction_id, status pending|confirmed)`, both unique;
    validations: different accounts, opposite amounts, within a date range, same family.
  - The match is one SQL over entries: same currency and exactly opposite amount, different account,
    dates within 4 days, excluded rows and already-linked rows skipped, rejected pairs skipped;
    cross-currency allowed within an exchange-rate tolerance (10% by default, capped at 50%), and only
    between linked accounts. Ordered by date difference; each transaction is used once.
  - `Transfer.kind_for_account` names the movement from the destination account (loan_payment,
    cc_payment, investment_contribution, funds_movement); loan and investment legs still count in
    budgets. `reject!` records the pair and destroys the transfer. Optional fee transactions.
- **Financer**:
  - Same model and rules; the pairing is a pure function (`transferCandidates`/`pickTransfers`) tested
    without a database. Exact same-currency pairs beat converted ones, then the closest dates; a pair that
    was one of several equally good options is flagged ambiguous.
  - Auto-matches are always created **pending**; both legs are already kept out of spending, so numbers
    are right before anyone confirms. Rejecting unlinks and remembers; confirming is one click.
  - Cross-currency pairs need an exchange rate that actually exists and the received amount must be
    within 10% of the converted one; with no rate the pair is never proposed (no guessing).
  - Linking by hand shows candidates in the other accounts (±8 days), refuses unequal amounts, and a
    manual transfer between currencies requires the amount that arrived.
  - `in_analytics` was changed so the outgoing leg of a **loan payment** or **investment contribution**
    counts as spending (like Sure's budgets); plain transfers and card payments stay out.
  - Transfers made before this existed were back-filled from their shared `transfer_group`.
  - The daily job also runs the matcher, so imported statements pair up without a click.
  - Optional transfer fee on creation is booked as its own expense on the source account.
- **Not carried over (and why)**:
  - Destination-side fee transactions: rarely separate in bank data; the source fee covers the
    common case.
  - "Restrict cross-currency to linked accounts / require a common writer": depend on bank links and
    account sharing (later steps).

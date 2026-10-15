# Sure audit 002 — typed accounts, valuations, loans, exchange rates

## app/models/account.rb + accountable models (depository, credit_card, loan, property, vehicle, investment, crypto, other_asset, other_liability) → `accounts.kind/subtype/details`
- **Why**: a household holds very different things: a savings account, a card, a home loan, a flat, a
  car, a demat account. Each has different facts and a different meaning of "balance".
- **How (Sure)**: delegated types. `accounts` has `accountable_type/id`, and each type has its own table
  (`loans`, `properties`, `vehicles`, `credit_cards`...) holding that type's columns plus a `subtype`
  string validated against a per-class constant (SUBTYPES), a `classification` generated column
  (asset/liability from the type) and `locked_attributes` so a provider sync never overwrites a field the
  user edited. Subtype lists carry regional tax treatment (US 401k, UK ISA, India PPF/NPS/FD...).
- **Financer**: one `accounts` table with `kind`, `subtype` and a validated `details` jsonb. The shape
  of `details` is decided per kind by `parseAccountDetails` (zod) in the core package, so the API, the web
  form and the assistant all share one definition. Trade-off: no per-type columns to query by in SQL;
  chosen because nothing needs to filter on a loan's term, and a new field never needs a migration.
  Indian subtype list (home loan, gold loan, PPF, NPS, EPF, SSY, SGB, FD/RD...) instead of the US set.
  `exclude_from_reports` mirrors Sure; `locked_attributes` is not carried over until connectors exist.
  Liabilities are stored negative everywhere (`other_liability` added to the liability set).

## app/models/valuation.rb, account/reconciliation_manager.rb, balance/* → `account_valuations`, `account_balances`
- **Why**: some accounts have no register (a house), and for the others a person sometimes says
  "my statement shows X on date D".
- **How (Sure)**: valuations are *entries* of three kinds (opening_anchor, current_anchor,
  reconciliation); balances for every day are materialised by forward/reverse calculators and a sync job.
  Reconciling creates a valuation entry and the calculators adjust the series.
- **Financer**: a small `account_valuations` table plus a view `account_balances`: valuation-kind
  accounts are worth their latest valuation; register accounts are opening balance + transaction total
  (the trigger-maintained `account_totals`). Reconciling a register account posts exactly one adjusting
  transaction (`kind = reconciliation`, excluded from analytics) and replaces it if the same date is
  reconciled again, so it is repeatable. No daily balance table yet: charts will derive history from
  transactions and valuations on demand (see "Not carried over").

## app/models/loan.rb, loan/amortization_math.rb, loan/simulator.rb → `packages/core/src/loans.ts`
- **Why**: show a monthly payment, payoff date and total interest from the loan's terms.
- **How (Sure)**: BigDecimal annuity maths; a variable-rate schedule with changes parsed from jsonb;
  insurance on the loan; payoff charts.
- **Financer**: exact bigint fixed-point (scale 10^18), interest rounded half-up once per month, final
  instalment clears the balance to exactly zero, month-end start dates stay valid (31 Jan -> 28 Feb).
  Rate changes re-level the payment over the remaining term. Checked against the published figure
  (10 lakh, 8%, 20 years = Rs 8,364.40). **Not carried**: loan insurance, prepayments, payoff charts.

## app/models/exchange_rate.rb, exchange_rate/provided.rb → `exchange_rates`, `packages/core/src/fx.ts`
- **Why**: add up accounts held in different currencies.
- **How (Sure)**: global `exchange_rates` table, nearest-rate lookup within 5 days, a provider
  (Frankfurter and others) fetched on demand and cached, and **a missing rate silently becomes 1**
  (`rates_for` returns 1 with a log line).
- **Financer (deliberately different)**:
  - rates are per household, so one household's manual rate never changes another's numbers;
  - a missing rate is never treated as 1: that account is left out of net worth and the dashboard
    says how many are unconverted and which currency needs a rate;
  - rate maths is integer (scaled by 10^10) and respects each currency's minor-unit digits;
  - nearest-previous lookback is 30 days for net worth, an inverse pair is used when only the opposite
    quote exists, and a manual rate is never overwritten by the provider;
  - the provider is **off by default** (`FX_PROVIDER=off`). When on, only a currency pair is sent.

## Not carried over yet (with reason)
- Daily balance history and net-worth-over-time chart: needs a balances table or on-demand series; it
  arrives with the reports step.
- Provider-supplied property valuations (RentCast, Realie): external service.
- Per-account `locked_attributes`: only meaningful with bank connectors.
- Credit-card statement-cycle logic and payment-due reminders: arrives with recurring and bills.

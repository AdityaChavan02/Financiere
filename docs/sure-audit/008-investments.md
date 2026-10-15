# Sure audit 008 — securities, trades, holdings, portfolio

## security.rb (328), security/*, holding.rb (350), holding/* (forward/reverse calculators, materializer, cost-basis tracker), trade.rb (274), investment_statement.rb (398) → `securities`, `security_prices`, `security_splits`, `trades`, `holdings_current`
- **Why**: stock, fund and gold holdings change in value every day without any transaction, so an
  investment account is "cash + what you hold at today's prices", and the user wants gain, allocation
  and a return figure.
- **How (Sure)**:
  - `securities` is a global catalogue (ticker, exchange MIC, provider, health checks, classification
    asset_class/asset_sub_class from a provider or AI) and `security_prices` daily prices fetched from
    market-data providers (Tiingo, Twelve Data, Yahoo, EODHD, MFAPI, MOEX...).
  - A `Trade` is an entry (qty signed, price, fee, activity label, exchange rate in `extra`); it moves
    the account's cash.
  - **Holdings are materialised for every day**: a forward calculator walks trades day by day (or a
    reverse calculator walks back from a provider's current holdings), applies splits, tracks average
    cost with a `CostBasisTracker`, gap-fills days with no price, and upserts rows into `holdings`;
    a materializer job re-runs after any change.
  - Internal movements (Transfer / Sweep) are excluded from cost basis; securities transferred in have
    "unknown" cost basis. The investment statement sums value, cost, contributions, income and flows.
- **Financer**:
  - **Household-scoped catalogue with hand-entered prices.** No market-data call is made; nothing about
    what is owned leaves the machine. A price paid on a trade is stored as that day's price point.
    A provider can be plugged in later by the connector framework (AMFI for Indian mutual-fund NAVs is
    the obvious one).
  - **Exact arithmetic**: quantities and unit prices are 8-decimal integers (bigint scaled 10^8), money
    is minor units, rounded once (`valueMinor`). Fractional units and crypto are exact.
  - **Replay on demand instead of daily materialisation.** The ledger (`Ledger` in core) replays a
    handful of trades and splits per account in microseconds, so the app computes holdings for any date
    directly. Only *today's* holdings are stored (`holdings_current`) so the database can read
    `cash + holdings` in one view (`account_balances`). No gap-filling, no materializer job, no
    reverse calculator.
  - **Two cost methods side by side**: average cost (the portfolio view, as Sure) and first-in-first-out
    lots (the Indian capital-gains method), with the holding period of each lot consumed, so a sale shows
    short/long term. Splits and bonus issues are first-class (a 1:1 bonus is 2:1) and a split cannot make
    an existing sale impossible.
  - **A sale can never exceed what was bought**: any add/edit/delete that would take a position below
    zero on any date is refused with the date.
  - Reconciling an account that has holdings corrects *cash* so total value matches the statement; an
    investment account in another currency than its security is refused (no silent conversion).
  - Money-weighted return (XIRR) across household-currency investment accounts from deposits,
    withdrawals and today's value; income (dividends/interest) labelled on cash transactions.
  - **Goals counting contributions only** now exclude unrealised gain, realised gain and income from an
    investment account's balance, closing the gap noted in audit 003.
- **Not carried over (and why)**:
  - Provider health checks, price-plan restrictions, classification by provider/AI: no providers.
  - Reverse calculator (holdings from a provider's snapshot): connector phase.
  - Per-day holding history table and the gap-filler: replay replaces it.
  - Cost-basis "unknown" for transferred-in securities: transfers of units are recorded with a cost
    (trade with no cash), so basis is always known; revisit if a connector delivers unknown basis.
  - Multi-currency holdings inside one account: needs per-security FX; one currency per account for now.
  - Crypto wallet/exchange sync and staking: connector phase.

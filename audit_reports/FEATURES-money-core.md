# Money-core and wealth audit (scratch)

Scope: accounts and balances, transactions (create, edit, split, delete, transfer), FX, loans, goals, pots, sinking funds, money owed, net worth, investments, property, insurance, the Plan engine and its templates, plus the screens that expose them. Not covered here (other audits): categorisation, import, insights, budgets, recurring bills, home tiles.

Method: read the code named in each row. "Evidence" is file:line read in this pass. "Domain" notes (Indian tax and CFA practice) come from my own knowledge, not from the repo; items marked **[verify with CA]** must be confirmed against the current Finance Act before anyone relies on them. "Not verified" means I did not trace it end to end.

Status follows README.md. Where I would downgrade to beta given what I found, the Verdict says so.

Severity: High = can give a wrong number or wrong verdict without the user noticing. Med = wrong or misleading in common cases, or a design cost. Low = polish or small risk.

---

## Top findings (read these first)

1. **M-061 / M-067 Goals double count.** Two goals on the same account with no earmark each claim the whole remaining balance, and each is judged "on track" against the whole account's net inflow. Progress and status are wrong the moment a person has two goals on one account.
2. **M-111 The Plan projection assumes the household already holds the target mix.** The blended return is computed from the target allocation, not what is held. A household that is 90% in a savings account is projected at the template's return from month one, with no cost or tax of getting there.
3. **M-030 / M-027 Foreign-currency spending silently disappears from every total.** `analytics_lines` drops any line with no rate, the refresh job fetches only today's rate (no history), and the desktop engine registers the refresh job with `enabled: false`. A dollar account with historical transactions and no manually entered rates is under-counted in home, budgets, reports and plan.
4. **M-048 / M-045 Capital-gains term logic is not safe as a tax figure.** Mutual funds are one class (equity and debt funds are treated alike), bonus shares keep the original holding period, no grandfathering, no exemption, no tax. Fine as a labelled tracker, risky as numbers a person copies into a return. **[verify with CA]**
5. **M-008 Reconciliation plugs differences with an excluded "Balance adjustment" transaction.** This hides the very errors (missing or duplicated imports) the reconciliation should expose.
6. **M-105 / M-106 Cover adequacy uses arbitrary multiples.** Life cover is 12x current household income with all persons' term and endowment policies summed; health cover is "12 months of household spending". Neither resembles how a CA/CFA sizes cover (human-life-value or need-based; family-floater plus top-up by city).
7. **M-004 Opening balance is unconstrained.** No sign rule per account kind, and `opening_date` is not used by the balance view, so transactions dated before it are still added.
8. **M-054 / M-083 / M-020-series: the same asset can be recorded in 2-3 places** (investment account subtype vs physical holdings vs property account vs property record). Net worth guards one case (property linked to an account) but not the others.
9. **M-001 Currency of an account can be edited after it has transactions** (`accounts.ts:135`, no guard). Every historic amount is silently reinterpreted.
10. **Three different "months to save" formulas** for one concept (goals 30-day rounded, pots ceil(days/30), sinking funds calendar months): M-066, M-073, M-076.

---

## A. Accounts and balances

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-001 | Account record: create, edit, archive, delete-if-empty | Available | Name, kind, currency, institution, last 4, owner person, notes. Delete only when no transactions; otherwise archive. | `routes/accounts.ts:92-124, 126-185, 187-210` | `currency` is in the patch column map (`:135`) with no guard once transactions exist, so history is reinterpreted. `kind` can change without re-checking sign conventions. | High | Keep; lock currency (and sign-relevant kind changes) once an account has transactions. |
| M-002 | Account kinds (11) | Available | bank, cash, credit_card, loan, investment, crypto, property, vehicle, other_asset, other_liability, other(legacy). | `accountTypes.ts:9-22` | `other` is legacy and treated as an asset. `other_liability` is both a "valuation" kind and a "liability" kind, so its sign depends on what the user types as the valuation. | Low | Keep; retire `other`. |
| M-003 | Account subtypes (~50) | Available | Labels such as Savings, Home loan, PPF, SGB. | `accountTypes.ts:39-86` | Only `assetClassOfAccount` reads subtypes for behaviour (`plan.ts:48-56`). The rest are labels. US terms in an Indian app ("Current / checking", "Money market", "Certificate of deposit"). | Low | Trim to the subtypes that change behaviour; drop US-only ones. |
| M-004 | Opening balance and opening date | Available | Starting balance for each account; balance = opening + transactions. | `schemas.ts:70-71`, `008_typed_accounts.sql:48-60`, `011_investments.sql:78-98` | No sign validation per kind (a loan opened with a positive number reads as an asset). View ignores `opening_date`, so earlier-dated transactions are added on top of an as-of-date balance. | High | Keep, but validate sign by kind and warn on transactions before the opening date. Consider merging with M-008 (an opening balance is a first reconciliation). |
| M-005 | Running balance trigger (`account_totals`) | Available | Trigger keeps sum and count per account so balances are cheap to read. | `003_performance.sql:9-50` | Correct for insert, update, delete. One hot row per account serialises concurrent writes to the same account. No periodic check that stored total equals the real sum (restore or manual SQL could drift). Pending and excluded transactions are included. | Low | Keep; add a verification job. |
| M-006 | Valuation-only kinds (property, vehicle, other asset or liability) | Available | Balance = latest recorded valuation, else opening balance. | `011_investments.sql:78-85` (`CASE WHEN a.kind IN (...)`) | Transactions posted to such an account are ignored in its balance. A valuation of any age counts in full, with no age flag. | Med | Merge with M-087 (valuation entry) as one concept. |
| M-007 | Investment account balance | Available | Opening + cash transactions + trade cash + holdings value. | `011_investments.sql:86-98`, `investments-service.ts:197-200, 249-270` | Meaning of the opening balance is ambiguous (cash, or cash plus holdings?). If holdings are added by trades afterwards, value can be counted twice. Not verified end to end. | Med | Keep; define the opening balance as cash only and say so on the form. |
| M-008 | Reconcile to a statement balance | Available | Enter the real balance on a date; the app posts an adjusting transaction for the gap. | `routes/valuations.ts:70-130` | The adjustment is `kind='reconciliation'`, `excluded=true`, labelled "Reconciled to statement balance". It plugs the gap instead of reporting it, so missing or duplicate imports vanish. Replaces an earlier adjustment on the same date. | High | Keep, but show the gap as an unexplained difference and ask what it is before posting. |
| M-009 | Archive and "exclude from reports" | Available | Two switches that remove an account from lists and from net worth. | `routes/accounts.ts:187-210`, `wealth-service.ts:113-114` | Two overlapping switches for similar effects, plus a third on transactions (M-017). | Low | Merge into one. |
| M-010 | Account type facts: loan terms | Available | Rate, term, start date, original principal, down payment, rate changes. | `accountTypes.ts:93-104`, `AccountExtras.tsx:187-198` | Feeds M-033 to M-036 only. `downPaymentMinor` is stored and unused (grep found no consumer). | Low | Keep; drop down payment unless used. |
| M-011 | Account type facts: credit card | Available | Limit, APR, minimum payment, annual fee, statement day, due day, expiry. | `accountTypes.ts:106-118`, `AccountExtras.tsx:210-221` | Collected and stored; grep finds no consumer outside the form (no utilisation, no interest, no due reminder). Data-entry cost with no payoff. | Med | Remove, or wire due day to alerts and limit to a utilisation figure. |
| M-012 | Account type facts: property and vehicle | Available | Area, year built, purchase date and price; make, model, year, registration, mileage. | `accountTypes.ts:120-135` | Purely descriptive. Property facts duplicate the separate `properties` record (M-083). | Low | Merge with M-083. |
| M-013 | Account tax treatment (taxable, tax-deferred, tax-exempt) | Available | Flag on investment and crypto accounts. | `accountTypes.ts:88, 137`, `AccountExtras.tsx:132, 282` | Collected, not consumed anywhere found. | Low | Remove until tax features exist. |

## B. Transactions

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-020 | Create a transaction by hand | Available | Account, date, signed amount, payee, memo, category, merchant, tags, kind, state. | `routes/transactions.ts:174-236`, `TransactionForm.tsx:180-356` | No duplicate guard on manual entry. No check against account opening date. Rules run after insert and a refund suggestion is made. Sign is entered as an "Money out or in" toggle. | Med | Keep. |
| M-021 | Edit a transaction | Available | Patch any field; edits lock those attributes against later rules and re-imports. | `transactions.ts:238-328` | Concurrency check only when the client sends `expectedUpdatedAt` (`:289`); otherwise last write wins. Changing the amount of one leg of a transfer is not mirrored to the other (`:249`). Changing date likewise (`:248`). | Med | Keep; mirror leg edits or block them. |
| M-022 | Delete a transaction | Available | Hard delete; deleting one transfer leg deletes both. | `transactions.ts:330-349` | No undo or soft delete; audit records only a count. A delete on an imported row may be re-imported later (not verified). | Med | Keep; add undo. |
| M-023 | Split a transaction across categories | Available | Parts must sum to the amount, enforced at commit. | `007_organise.sql:57-107`, `TransactionExtras.tsx:27-80` | Confirmed refunds are netted only for unsplit transactions (`030_analytics_home_currency.sql:56-57` vs `:71-74`). Split action lives inside the edit dialog. | Low | Keep. |
| M-024 | Transaction kind | Available | standard, one_time, cc_payment, loan_payment, investment_contribution, reconciliation. | `transactions.ts:197, 266`, `plan.ts route:~79` and `goals-service.ts:57` filter on `investment_contribution` | Meaning of each kind is scattered across queries. `cc_payment`, `loan_payment` and `investment_contribution` are "money moved to another own account", which is a transfer (M-030s). | Med | Merge with transfers. |
| M-025 | Pending vs posted state | Available | A `state` flag from the form. | `TransactionForm.tsx:77`, `transactions.ts:267` | Balance trigger counts all states, so pending items change the balance. | Low | Keep; document or exclude from balance. |
| M-026 | Excluded flag | Available | Hides a transaction from analytics. | `transactions.ts:265`, `goals-service.ts:145` | Three exclusion mechanisms overlap: `excluded`, `in_analytics`, account `exclude_from_reports`. | Low | Merge into one concept. |
| M-027a | Tags | Available | Free labels on transactions. | `transactions.ts:84-104, 314-322` | Replace-all semantics on patch. | Low | Keep. |
| M-027b | Merchant link | Available | Manual merchant on a transaction. | `transactions.ts:97-103, 263` | Overlaps payee cleaning (categorisation audit). | Low | See categorisation audit. |
| M-027c | Receipt attachments | Available | Attach a file to a transaction. | `TransactionExtras.tsx:254-261` | Not traced further. | Low | Keep. |
| M-028 | List, filter, search, paginate | Available | Keyset pagination, account, category (recursive), dates, tag, merchant, kind, excluded, text. | `transactions.ts:111-172` | No amount-range filter. Text search is `ILIKE '%q%'` on payee and memo only. | Low | Keep. |
| M-029 | Bulk set category | Available | Up to 500 ids; skips transfers; locks category. | `transactions.ts:431-451` | No dry-run count shown before applying (UI not walked). | Low | Keep. |
| M-029b | Apply rules to uncategorised | Available | Runs rules over uncategorised rows. | `transactions.ts:453-458` | See categorisation audit. | Low | See categorisation audit. |

## C. Transfers

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-030 | Create a transfer | Available | Two linked legs, optional cross-currency receive amount and a fee booked as its own expense. | `transactions.ts:352-429` | Cross-currency exchange gain or loss is not recorded. Fee is created uncategorised. A transfer into a valuation-only account (M-006) is invisible in that account's balance. | Med | Keep. |
| M-031 | Transfer kind from account types | Available | `transferKindFor` picks cc_payment, loan_payment, investment_contribution from the destination. | `transactions.ts:396`, `transfers.ts:137` | Overlaps M-024. | Low | Merge with M-024. |
| M-032 | Transfer detection and review | Available | Suggests pairs across accounts. | `TransferReview.tsx`, `transfers.ts` | Import audit covers matching. Not re-audited. | n/a | See import audit. |

## D. Currency and FX

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-040 | Rate store, per household | Available | Rates per pair per date; manual entry beats auto. | `001`/`008` `exchange_rates`, `routes/fx.ts:21-95`, `fx-service.ts:294` | A manual rate is protected from overwrite (good). One rate per day per pair. | Low | Keep. |
| M-041 | Automatic rate refresh | Available | Fetches today's rate for each foreign currency into the home currency from a public source. | `fx-service.ts:265-301`; registered `enabled:false` in `desktop/engine/main.ts:140` | Latest rate only, no history backfill, so past foreign transactions have no rate. Disabled in the desktop app, so the "refresh" button there errors with "switched off" (`fx-service.ts:268`). Rate is a JS float formatted to 10 places. | High | Keep; fetch the range needed or explain that rates are manual on the desktop app. |
| M-042 | Pick a rate: exact, nearest earlier within lookback, inverse | Available | `pickRate`, default 7 days, 30 in settings. | `fx.ts:198-220`, `settings.ts` `fxLookbackDays` | Correct. Lookback is a hidden setting. | Low | Keep. |
| M-043 | Convert with exact integers and minor-unit shift | Available | `convertMinor` handles JPY 0, INR 2, KWD 3, rounds half away from zero. | `fx.ts:173-184`, SQL twin `030:9-39` | Correct. Two implementations (TypeScript and SQL) must stay identical; the exponent table is duplicated. | Low | Keep; add a parity test if absent. |
| M-044 | Convert analytics lines at transaction-date rate | Available | `analytics_lines` converts every line to home currency; lines without a rate are left out. | `030_analytics_home_currency.sql:41-83` | Left-out lines are silent in totals; `analytics_lines_all` exists but the net-worth tile is the only place seen that warns (`Dashboard.tsx:145-149`, accounts only). | High | Keep; surface "N transactions not counted" wherever totals are shown. |
| M-045a | Convert net worth at today's rate | Available | Per account at latest rate within lookback; counts those without a rate. | `wealth-service.ts:95-101, 138-148` | Fine. Shows `rateAsOf` (oldest rate used). | Low | Keep. |
| M-045b | Show stale-rate date | Available | Tile shows "rates from <date>". | `Dashboard.tsx:145-148`, setting `fxStaleAfterDays` | Fine. | Low | Keep. |

## E. Loans

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-050 | EMI (level payment) | Available | Exact bigint maths at 1e18 scale, monthly rate = annual/12. | `loans.ts:49-66` | Matches a standard reducing-balance EMI. No pre-EMI interest, no moratorium (education loans), no daily-balance interest as some lenders use. | Med | Keep. |
| M-051 | Amortisation schedule | Available | Per instalment: interest, principal, balance; final instalment clears the balance. | `loans.ts:78-135` | Negative amortisation is clamped to zero principal (`:112`) instead of flagged. Instalment date is "same day of month" from the start date. | Low | Keep. |
| M-052 | Variable-rate changes | Available | Rate changes re-level the EMI over the remaining term. | `loans.ts:96-106`; up to 60 changes (`accountTypes.ts:100-103`) | Indian lenders commonly keep the EMI and move the tenure, with the borrower given a choice; this model always changes the EMI. Changes are typed in by hand. **[verify with a lender or RBI circular]** | Med | Keep; offer "keep EMI, change tenure". |
| M-053 | Planned vs actual loan balance | Available | Compares the schedule's balance today with the account's real balance. | `routes/valuations.ts:148-199` | Schedule always starts from original principal and start date; part payments, missed EMIs and tenure changes make planned and actual diverge permanently with no explanation. | Med | Keep; reconcile instead of just compare. |
| M-054 | Loan screen: repayment schedule | Available | Schedule table with "show all" toggle. | `AccountExtras.tsx:486-523` | Display only. | Low | Keep. |
| M-055 | Prepayment / part-payment simulation | not built | None. | grep for prepay: only `plan.ts` text and `FundsAndPending.tsx` | The single most useful loan question ("what if I prepay X") is absent. Principal and interest split exists but is not shown for 80C and Section 24(b). **[verify with CA]** | Med | Add; high value, low conceptual cost. |

## F. Goals, pots, sinking funds, money owed

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-060 | Goal record | Available | One-off or maintained; fixed target or "N months of spending"; target date. | `goals-service.ts:23-40, 93-267`, `Goals.tsx:483-548` | Two kinds and two target modes multiply the cases the screens must explain. | Med | Keep; consider dropping "maintained". |
| M-061 | Link a goal to accounts and share their balance | Available | Goal "backing" is the account balance, scaled by earmarks. | `goals.ts:22-31`, `goals-service.ts:191-214` | Unallocated goals each get `balance - others' earmarks`, so two unallocated goals on one account both count the whole remainder (`goals.ts:29-30`). | High | Keep; divide unallocated remainder among unallocated goals, or require an earmark. |
| M-062 | Fixed earmark per goal-account | Available | A goal can claim a fixed amount; scaled down pro rata if over-subscribed. | `goals.ts:24-27` | Correct and floors so it never over-claims. | Low | Keep. |
| M-063 | Currency mismatch between goal and account | Available | Backing becomes zero. | `goals-service.ts:203` | A goal in INR linked to a USD account shows no progress and no explanation. | Med | Convert, or block the link. |
| M-064 | Progress basis: balance vs contributions | Available | "Contributions" subtracts all market gain, realised gain and dividends from an investment balance. | `goals-service.ts:153-161, 192-196, 217-240` | Approximation (gain minus withdrawals and fees not handled); loads the whole portfolio per call. | Low | Remove; show balance only. |
| M-065 | Target as "N months of spending" | Available | Median monthly spending over the last N complete months. | `goals-service.ts:48-64, 187-189` | Includes all spending (not essentials plus EMIs). Falls back to the fixed target silently when the median is zero. Months with no spending are skipped, not counted as zero. | Low | Keep; label the basis. |
| M-066 | Required per month | Available | Remaining / (days/30), rounded up. | `goals.ts:56-67` | Differs from M-073 and M-076 for the same idea. | Med | Merge the three into one function. |
| M-067 | Pace and status (on track, behind, reached, funded, depleted) | Available | Pace = net inflow on linked accounts over `goalPaceDays`, / 3 months; compared to required. | `goals-service.ts:142-151, 221-223`, `goals.ts:70-91` | Net of all transactions, so a salary account looks like fast saving and an account used for spending looks like none. The same account's pace is credited in full to every goal on it. | High | Keep; measure contributions to the goal, not account movement. |
| M-068 | Percent shown capped at 99 until reached | Available | `percent` never shows 100 unless fully met. | `goals.ts:44-48` | Good psychology. | Low | Keep. |
| M-069 | Pledges ("I will put 5,000 towards this") | Available | Creates an open pledge, later matched to a deposit within 5 days and 1% or 0.50. | `goals-service.ts:269-330`, `goals.ts:102-111`, `009_goals_recurring.sql:42-59` | A loop of queries per pledge; matching tolerance of 1% accepts a ₹1,000 gap on ₹1 lakh. Much machinery for a small benefit. | Low | Remove candidate (pace and transfers already show it). |
| M-070 | Goal "consume" (money used) | Available | Records money spent from a goal. | `routes/goals.ts:335-386`, `Goals.tsx:692-711` | Manual counter separate from real transactions. | Low | Merge into pots or remove. |
| M-071 | Goal states: complete, pause, archive | Available | | `routes/goals.ts:291-334` | `completed_minor` freezes the backing at completion. | Low | Keep. |
| M-072 | Pots: sub-targets inside a goal | Available | Pot with target, date, and manual entries in or out. | `pots.ts:113-212`, `routes/pots.ts`, `018_goal_pots.sql` | Pot "saved" is a manual tally unrelated to account balances or goal backing; two parallel progress ledgers for one goal. | Med | Merge into goals (a goal may have sub-goals backed by the same accounts). |
| M-073 | Pot status and needed per month | Available | `ceil(days/30)` months; states done, on_track, behind, overdue, no_date, not_started. | `pots.ts:145-195` | Third formula (see M-066). Variable named `added90` but window is `goalPaceDays` (`routes/pots.ts` select). Plan route hardcodes 90 days instead (`routes/plan.ts:~105`). | Med | Merge. |
| M-074 | Pots ranked by effort | Available | Overdue first, then largest monthly gap. | `pots.ts:197-212` | Fine. | Low | Keep. |
| M-075 | Sinking funds | Available | Named fund with target, date, manual contributions. | `routes/ledger.ts:679-785`, `FundsAndPending.tsx:63-165` | Same concept as goals and pots, with a third monthly formula using calendar months (`ledger.ts:697-704`). Contributions are manual and not tied to an account. | Med | Merge with goals. |
| M-076 | Money owed to you / by you | Available | Receivable or payable items with partial settlements; auto-close when paid. | `routes/ledger.ts:787-890`, `FundsAndPending.tsx:327-373` | Not in net worth (wealth reads only accounts, holdings, properties). Not linked to bank transactions. No write-off. Optional inclusion in "left to spend" (`settings.ts` `pendingInLeftToSpend`). | Med | Keep; add to net worth as asset and liability. |

## G. Net worth and wealth

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-080 | Net worth snapshot | Available | Accounts + physical holdings + unlinked properties, home currency. | `wealth-service.ts:88-213`, `Dashboard.tsx:137-150` | Today only: no history or trend found in `home.ts`/`Dashboard.tsx`. No liquid / locked split (EPF, PPF, NPS are inside it). Excludes M-076 and policy values. | Med | Keep; add history and liquid vs locked. |
| M-081 | Asset class of an account | Available | PPF, EPF, NSC, SSY, SCSS, FD, RD, life insurance = debt; SGB, gold = gold; all other investment = equity; crypto = equity. | `plan.ts:46-56`, `wealth-service.ts:25-34` | Mutual funds are all "equity" whatever they hold (debt and liquid funds included). NPS is a blend. Crypto is not equity. These feed the allocation drift step. | Med | Keep; classify by scheme type, add a crypto class. |
| M-082 | Warn that some accounts were not counted | Available | "N not counted (no rate)" on the net worth tile. | `Dashboard.tsx:148-150` | Good. Only for accounts, not transactions (M-044). | Low | Keep. |
| M-083 | Property record | Available | Name, kind, address, person, linked account, linked loan, purchase, value, costs. | `routes/ledger.ts:279-375`, `Properties.tsx` | A property can also be an account of kind `property` (M-006, M-012). Net worth avoids counting both only when the record is linked to the account (`wealth-service.ts:127-129`). | Med | Merge into the property account kind. |
| M-084 | Property value history | Available | Value points (purchase and estimates); growth since first, last 12 months, compound per year. | `propertyValue.ts:240-266`, `ledger.ts:414-465` | Growth runs from the first point, which is the purchase price only if one was entered. No ownership-cost view (stamp duty, registration, brokerage). Valuations are typed by hand. | Low | Keep. |
| M-085 | Property equity | Available | Value minus the linked loan's balance. | `propertyValue.ts:268-276`, `ledger.ts:309-318` | Ignores selling costs and tax. Fine as "equity", not as "what you'd receive". | Low | Keep. |
| M-086 | Property running costs and income ("Who pays what") | Available | Costs and receipts per frequency, yearly totals. | `ledger.ts:466-505, 325-335` | No yield, no Section 24 standard deduction, no link to recurring bills. | Low | Merge with recurring bills. |
| M-087 | Manual valuation entry | Available | Valuation per date for valuation-kind accounts. | `valuations.ts:58-130` | Rejects dates before the opening date. For non-valuation accounts this is M-008. | Low | Merge with M-008. |
| M-088 | Physical holdings (gold, jewellery, silver, bonds, FD, RD) | Available | Quantity x daily rate; held, pledged, sold, gifted. | `ledger.ts:507-604`, `wealth-service.ts:117-125, 157-174`, `Holdings.tsx` | FD, RD, SGB, gold also exist as investment-account subtypes (`accountTypes.ts:66-81`). Rates are typed by hand daily. Jewellery is valued at metal rate with no purity or making-charge handling. | High | Merge with investment accounts. |
| M-089 | Holding rate table ("Today's rates") | Available | One rate per key per date. | `ledger.ts:586-604`, `Holdings.tsx:270` | Manual; stale rates look like current value. | Med | Keep until live prices exist. |

## H. Investments

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-100 | Security master | Available | Ticker, name, kind, exchange, currency, asset class, sub-class. | `Investments.tsx:514-830`, `investments-service.ts:170-175` | No ISIN or scheme code; funds are identified by free text. | Med | Keep; add identifiers. |
| M-101 | Record a trade | Available | Buy or sell with units (8 decimals), price, fee, date; must match the account currency. | `routes/investments.ts:386-433` | Manual entry only here (import audit covers statements). Writes a `security_prices` row from every trade (M-107). | Med | Keep. |
| M-102 | Trade "settles cash" flag | Available | Whether the trade moves cash in the account register. | `investments.ts:cashFor`, `011_investments.sql` | Choice invites double counting with bank-side transfers. | Med | Keep; default from account type. |
| M-103 | FIFO lots and realised gain | Available | Consumes oldest lots first; records cost per lot part. | `portfolio.ts:157-203` | Correct for demat shares and funds. Sells above holdings are clamped silently (`:169`). | Low | Keep. |
| M-104 | Average-cost position | Available | Maintains running average cost alongside the lots. | `portfolio.ts:83-89, 172-190` | Position cost and "unrealised gain" use average cost; tax uses FIFO. Two cost bases for the same holding. | Med | Merge to FIFO only. |
| M-105x | Splits and bonuses | Available | Scale lot quantities; "1:1 bonus is 2:1". | `portfolio.ts:62-68, 149-155` | A bonus issue is modelled as a split, keeping the original acquisition date and spreading cost. Under Indian rules a bonus share has zero cost and its holding period starts at allotment. No demerger, merger or rights. **[verify with CA]** | Med | Keep; add a distinct bonus event. |
| M-106 | Prices | Available | Manual price per security per date. | `Investments.tsx:477`, `investments-service.ts:75-88` | No live prices (roadmap). | High | Keep until prices are automated. |
| M-107 | Valuation at latest price, falling back to last trade | Available | `priceAsOf`; source "recorded" or "trade". | `portfolio.ts:271-280`, `routes/investments.ts:423-427` | Every trade inserts a price row, so after the first trade on a day the source is "recorded" and the "trade" fallback (and any staleness hint) is never seen. A holding never repriced looks valued at the price you paid. | High | Keep; store `source='trade'` and show price age. |
| M-108 | Holdings snapshot table | Available | `holdings_current` stored per account so balances are cheap. | `investments-service.ts:91-126`, `011_investments.sql` | Refreshed on trade or price writes; whole household's trades loaded in memory per portfolio call (`:158-183`). | Low | Keep. |
| M-109 | Long-term vs short-term | Available | 12 months for stock, ETF, mutual_fund; 24 otherwise; "more than N calendar months". | `portfolio.ts:319-349` | One class for all mutual funds. Debt funds bought after 1 April 2023 are always short-term (Section 50AA); gold and gold ETFs, unlisted shares, foreign shares and property each have their own periods and changed in July 2024. **[verify with CA]** | High | Keep with a per-scheme tax class; label as indicative. |
| M-110 | Realised gains by term, per sale | Available | Sales this financial year with gain, term (short, long, mixed). | `routes/investments.ts:681-713`, `portfolio.ts:355-372` | No tax computed: no annual exemption, no grandfathering of 31 Jan 2018 value, no set-off, no STT, no indexation. Not exportable for the return. **[verify with CA]** | Med | Keep as tracker; never display a tax payable. |
| M-111 | XIRR | Available | Money-weighted annual return per account and overall. | `portfolio.ts:384-410`, `routes/investments.ts:~588-610` | Bisection with an absolute NPV tolerance on amounts in minor units; multiple sign changes can give a different root; relies on possibly stale prices (M-107). | Med | Keep. |
| M-112 | Dividend and interest tagging | Available | `activity_label` on income transactions. | `investments.ts:~560-575`, `investments-service.ts:226-231` | Used to separate income from contributions in goals; no TDS tracking. | Low | Keep. |
| M-113 | Monthly value series and "Last 12 months" chart | Available | Holdings value at each month end. | `routes/investments.ts:634-680`, `Investments.tsx:353-360` | Month-end values use whatever price existed (M-107). | Med | Keep. |
| M-114 | Allocation view ("Where it is") | Available | Share by asset class. | `Investments.tsx:328` | Uses M-081 classes. | Med | Keep. |

## I. Insurance

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-120 | Policy record | Available | Insurer, number, kind, person, cover, premium, frequency, due, dates, nominee, status. | `routes/ledger.ts:92-104, 606-678`, `Policies.tsx` | Policies are not in net worth (surrender or maturity values of endowment or ULIP are ignored); `life_insurance` also exists as an investment subtype (`accountTypes.ts:79`). | Med | Keep; clarify protection vs savings policies. |
| M-121 | Total cover and annual premium | Available | Sums cover across active policies in the household currency. | `ledger.ts:606-633` | Adds term, health, vehicle and endowment cover into one meaningless total. | Med | Show by kind and by person. |
| M-122 | Premium becomes a bill | Available | A policy creates, updates and closes a recurring bill; paying advances the due date. | `policy-bill-service.ts:33-183` | Good integration. A cancelled bill is not recreated automatically (by design). | Low | Keep. |
| M-123 | Nominee tracking | Available | Counts active policies with a blank nominee. | `routes/plan.ts:160-161` | Blank-text test only. | Low | Keep. |

## J. The Plan (projection, protection, steps)

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-130 | Horizon picker (16 spans) | Available | 1 month to 75 years. | `plan.ts:13-30`, `PlanRoadmap.tsx:235-242` | Sixteen options for one question. | Low | Reduce to about five plus custom. |
| M-131 | Income and spending basis | Available | Average of the last N full months of positive and negative analytics lines. | `routes/plan.ts:73-100, 138-139` | "Income" is every positive line (refunds, interest, loan credits, gifts, sale proceeds), not categories of income. Annual items (insurance, fees, advance tax) distort a 3-month average. Months with no data are skipped, not zero. | High | Keep; compute from income categories and annualise lumpy items. |
| M-132 | Emergency fund check | Available | Months of spending held in bank and cash against N months. | `plan.ts:381-391`, `routes/plan.ts:141` | Target is all spending, not essentials plus EMIs. The same cash may back a goal (M-061) and the emergency fund. | Med | Keep. |
| M-133 | Savings rate | Available | Surplus as a share of income, with a step to reach 20%. | `plan.ts:499-509` | 20% is a generic rule; message "less than nothing" for a negative rate is harsh. Template guardrails use 15% or 20%. | Low | Keep; soften wording. |
| M-134 | Loan-payments-to-income check | Available | Up to 40% is "ok". | `plan.ts:431-442`, `routes/plan.ts:162-168` | Debt service comes only from recurring series of kind "installment"; EMIs not set up as recurring are missed. Plan uses 40%; templates use 20%, 30% or 35%; the same page shows both. | Med | Compute from loan accounts; one threshold. |
| M-135 | Life cover check | Available | Need = 12 x yearly household income; ok at 90% of that. | `plan.ts:392-399`, `routes/plan.ts:157-159` | A flat multiple that ignores age, dependants, liabilities and existing assets. Sums every person's term and endowment cover against household income. **[CFA view: use need-based cover]** | High | Replace with a need-based calculation. |
| M-136 | Health cover check | Available | Need = 12 x monthly household spending. | `plan.ts:400-407` | Spending is not a measure of medical risk; sensible cover depends on city, family size, age (floater plus top-up). | High | Replace. |
| M-137 | Will check | Available | Counts documents with "will" in the title. | `routes/plan.ts:91` | Substring match also finds "Goodwill", "Williams", "Freewill". | Med | Use a document type. |
| M-138 | Dependants count | Available | Number of people not "self". | `routes/plan.ts:173`, `plan.ts:98` | Counted and shown, never used in `buildPlan`. Parents and adult relatives count as dependants. | Low | Remove or use. |
| M-139 | Target allocation by horizon and profile | Available | Equity grows with years and is scaled by conservative or growth; cash, gold, silver and property by span. | `plan.ts:193-215` | Depends on horizon only: not age, income stability, existing cover or assets (EPF, property). A personalised allocation is investment advice territory under SEBI rules. **[verify with counsel]** | Med | Keep as illustration; legal review. |
| M-140 | Current vs target allocation and drift step | Available | Rebalance step when any class is 15 points off. | `plan.ts:262-300, 515-529` | No tax or exit-load cost shown for the rebalance. | Med | Keep. |
| M-141 | Projection engine | Available | Start pot plus monthly saving that steps up yearly, monthly compounding, nominal and real. | `plan.ts:225-244, 336-355` | Deterministic, pre-tax, pre-fee. Saving steps up at income growth (7%) while spending (and the independence number) rise at inflation (6%). No volatility, no sequence risk. | High | Keep; show a range, not one line. |
| M-142 | Return basis = target mix, not current | Available | `blended = blendedReturn(target, ...)` then simulated from today. | `plan.ts:317`, `:336` | Assumes immediate rebalancing at zero cost and tax. Overstates growth for most households. | High | Blend from current allocation, moving to target over time. |
| M-143 | Inflation, income growth, withdrawal rate, emergency months, term multiple, health months, risk profile, per-class returns (assumptions) | Available | Eight editable assumptions; defaults 6, 7, 3.5, 6, 12x, 12 months, balanced; returns cash 6, debt 7.5, gold 8, silver 7, equity 12, property 8. | `plan.ts:90-99, 589-607`, `PlanRoadmap.tsx:913-920` | Cash at 6% is above typical savings-account rates; all returns are pre-tax nominal; one inflation rate for all expenses (education and medical rise faster). Bounds are clamped silently. Defaults are unsourced in code. | Med | Keep; document sources and ranges. |
| M-144 | Financial independence number | Available | Annual spending x inflation / withdrawal rate, today and at the horizon. | `plan.ts:325-327` | Uses current spending including EMIs that will end and omits children's education and marriage; no retirement age or longevity; withdrawals untaxed. Name is emotionally loaded. | Med | Keep with clearer framing. |
| M-145 | Years at current pace | Available | First month the simulated pot exceeds the independence number. | `plan.ts:~348-362` | Inherits M-141 and M-142 flaws. | Med | Keep. |
| M-146 | Monthly saving needed | Available | Linear solve for the first-year amount that hits the target. | `plan.ts:~364-370` | "First-year amount, stepped up after" is hard to read. | Low | Keep; rephrase. |
| M-147 | Already due in this period | Available | Pots and funds due inside the horizon vs surplus. | `plan.ts:372-376`, `routes/plan.ts:140-160` | Goals without pots are ignored, so a house down payment goal is invisible to the plan. | Med | Include all dated goals. |
| M-148 | Next steps list | Available | About 11 rule-driven steps. | `plan.ts:444-545` | Described as "heaviest first" but pushed in a fixed order. Many steps are generic rules (20% saving, will). | Med | Order by impact on the numbers. |
| M-149 | Plan disclaimer | Available | Fixed text. | `plan.ts:~185` | Good; needs counsel sign-off with M-139. | Low | Keep. |

## K. Plan templates (the "way of looking after money")

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-150 | Template framework | Available* | Fixed mix, assumption overrides, guardrails, text (origin, psychology, asks, suits, not for), sources. | `planTemplates.ts:33-62, 538-631` | Substantial prose per template; psychology text profiles the user ("You sleep best knowing..."). *I would treat as beta. | Med | Keep the framework; cut the prose. |
| M-151 | Life-stage plan (default) | Available* | No fixed mix; mix follows span. | `planTemplates.ts:81-131` | Reasonable default; guardrails 6 months, 15% saving, 35% loans. | Low | Keep. |
| M-152 | Fortress balance sheet | Available* | 10 cash, 35 debt, 35 equity, 15 gold, 5 property; 12 months emergency; 15x life cover. | `:133-207` | Named after a US bank CEO's phrase; the template says it is the maker's reading, not his advice. Property share is zeroed when real estate is owned (`plan.ts:268-272`). | Low | Merge with a conservative profile. |
| M-153 | Patient compounder | Available* | 90 equity, 10 debt. | `:209-281` | Attributed to a 2013 US shareholder letter for S&P 500 and US bonds; applying 90% equity to an Indian household with a 12%-return assumption is aggressive. | Med | Remove (growth profile covers it). |
| M-154 | Index and forget | Available* | 60 equity, 40 debt. | `:283-340` | Attributed to a US index-fund author; "Indian low-cost index funds" not discussed. | Low | Merge with balanced profile. |
| M-155 | All seasons | Available* | 30 equity, 55 debt, 8 gold, 7 silver. | `:342-407` | A well-known risk-parity idea adapted without Indian context; silver at 7% and 7% return assumed. | Low | Remove. |
| M-156 | Four quarters | Available* | 25 each of cash, debt, gold, equity. | `:409-468` | Gold at 25% is high for the Indian setting and sets cash at 25% as an investment. | Low | Remove. |
| M-157 | Indian household core | Available* | 5 cash, 40 debt, 40 equity, 15 gold; returns equity 12, debt 7.5, gold 9; 20% saving. | `:470-536` | Cites a 2026 analysis and a press article for returns; sources are secondary. | Low | Keep. |
| M-158 | Build your own template from answers | Available* | Maps crash behaviour, tolerable fall, priority, years ahead, income stability, avoid list to a mix. | `planTemplates.ts:633-697` | Equity share = tolerable fall / 50% of assumed drawdown, then capped by years; no age or net-worth input. Behavioural profiling needs the same legal review as M-139. | Med | Keep; legal review. |
| M-159 | Guardrails | Available* | Checked against the person's real plan: emergency months, saving rate, loan ratio, shares of equity, debt, gold, cash. | `planTemplates.ts:556-631` | Each template re-defines thresholds. "Not enough records yet" appears when inputs are missing. | Low | Keep. |
| M-160 | Preview another template without choosing | Available* | `?template=` query overlays that template's settings. | `routes/plan.ts:38-40, 205-213`, `planTemplates.ts` routes | Good for comparison. | Low | Keep. |

## L. Settings that change money numbers

| ID | Feature | Status | What it does | Evidence | Flaws | Sev | Remove or merge? |
|---|---|---|---|---|---|---|---|
| M-170 | Household rules relevant here | Available | `fiscalYearStartMonth`, `fxLookbackDays`, `fxStaleAfterDays`, `planBasisMonths`, `goalPaceDays`, `budgetHistoryMonths`, `refundAttribution`, `pendingInLeftToSpend`. | `settings.ts:32-95`, `HouseholdRules.tsx` | About 40 knobs in all; changing `fiscalYearStartMonth` away from April would make "this financial year" gains wrong for tax purposes in India. Knobs conflict with "deep inside, simple outside". | Med | Hide all but a few; fix the Indian FY for tax views. |

---

## Screens walked and what each exposes

Every visible area in this scope is mapped to the IDs above. Anything not listed was not walked.

- **Accounts** (`pages/Accounts.tsx`): add or edit account (M-001 to M-004, M-010 to M-013), transfer between accounts (M-030), archived list (M-009). Exchange rates panel and loan schedule inside the account detail (`AccountExtras.tsx:486-665`): M-040, M-041, M-053, M-054.
- **Transactions** (`pages/Transactions.tsx`, `TransactionForm.tsx`, `TransactionExtras.tsx`, `TransferReview.tsx`): filters (M-028), bulk set category (M-029), add and edit (M-020, M-021), delete (M-022), split (M-023), tags, merchant, receipt (M-027a to c), kind, exclude, pending (M-024 to M-026), "Possible transfers" (M-032).
- **Plan** (`pages/Plan.tsx`): five tabs. *Strategy* = templates (M-150 to M-160). *Roadmap* = look ahead, already due, independence, protection, model vs held, next steps, goals needing effort, assumptions (M-130 to M-149). *Monthly budget* = budgets, covered in the insights audit. *Goals* = M-060 to M-071. *Sinking funds* = M-075.
- **Goals** (`pages/Goals.tsx`, `components/goals/GoalPots.tsx`): create or edit (M-060), put money into a goal ("Into which account"), "Paid from / Amount used" (M-070), finished goals (M-071), pots (M-072 to M-074).
- **Investments** (`pages/Investments.tsx`): tabs Holdings, Sales, Securities; record a trade, add a security, set price, record a split, "Where it is", "Last 12 months" with table toggle (M-100 to M-114).
- **Holdings** (`pages/Holdings.tsx`): held and closed tabs, totals, "Today's rates" (M-088, M-089).
- **Policies** (`pages/Policies.tsx`): active and other tabs, totals (M-120 to M-123).
- **Properties** (`pages/Properties.tsx`): list, value history, "Who pays what", documents (M-083 to M-086).
- **Owed to you, and by you** (`FundsAndPending.tsx:327-373`): M-076.
- **Dashboard net worth tile** (`Dashboard.tsx:137-150`): M-080, M-082.
- **Settings, household rules** (`components/settings/HouseholdRules.tsx`): M-170.

## Not verified in this pass

- Whether the web app warns when `analytics_lines` drops foreign-currency lines (M-044) on screens other than the net worth tile.
- Whether the pending-items inclusion setting changes net worth (it does not appear to).
- `cashFor` and the trade `settles_cash` default (M-102), and whether the UI defaults it sensibly.
- Hard-delete behaviour for transactions that have confirmed refund links (M-022).
- Plan route lines marked `~`: `routes/plan.ts` pot window of 90 days, `plan.ts` independence and needed-saving blocks, `investments.ts` XIRR and dividend queries (offsets taken from a grep, not a full read).
- All Indian tax and cover-sizing statements are from my own knowledge; they need a CA to confirm against the current Finance Act and IRDAI/SEBI rules before they drive any change.

## Out of scope, noted in passing

- `engine/migrate.ts` changed on disk during this pass (a checksum helper import); not part of this audit.

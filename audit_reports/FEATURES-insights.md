# Insights and presentation: atomic feature audit (scratch)

Scope: everything the app *tells* a person about their money: insights, home numbers, charts, alerts, reports, budget/recurring logic that feeds them, assistant answers. Read-only audit of `C:\Users\Aditya\Desktop\Financiere`. Every claim carries file:line. "Unverified" = read from code but not executed or not traced to the end.

Legend. Status = README bucket (Insights, alerts, reports, home = Available; Assistant = Beta). Severity = harm to trust if the figure or message is wrong or misleading for a real Indian household (Critical / High / Medium / Low). Verdict = could this be removed or merged.

Paths: `IS` = apps/api/src/insights-service.ts, `HOME` = apps/api/src/routes/home.ts, `NOTIF` = apps/api/src/routes/notifications.ts, `BS` = apps/api/src/budget-service.ts, `BUD` = packages/core/src/budgeting.ts, `REC` = packages/core/src/recurring.ts, `RS` = apps/api/src/recurring-service.ts, `REP` = apps/api/src/routes/reports.ts, `DASH` = apps/web/src/pages/Dashboard.tsx, `HB` = apps/web/src/components/home/HomeBlocks.tsx.

Shared facts used below:
- `in_analytics` = `(NOT is_transfer OR kind IN ('loan_payment','investment_contribution')) AND NOT excluded AND kind <> 'one_time'` (migrations/010:63-66). So EMIs and SIP transfers count as spending everywhere; one-time items are hidden from every average.
- "Income" everywhere = any positive analytics line (HOME:48, IS:118, REP:~150). There is no income/non-income distinction (loan received, asset sale, friend repaying, interest, salary all alike).
- Lines in a foreign currency with no FX rate are dropped silently from `analytics_lines` (migrations/030 header comment). No insight or number says so.
- Insights are computed on request and stored nowhere (IS:1-5).

---

## A. Insight engine (`/api/insights`, also top 6 on home)

### N-001 Category rise ("X is N% above your usual")
- Status: available. Tone: watch.
- Does: flags up to 2 categories running well above their usual by this day of the month.
- Formula: `cur` = −Σ amount (<0) in the leaf category from the 1st to today. `avg` = (−Σ amount where posted_on < month start AND day-of-month ≤ today's day, within the last H months) ÷ `obs`; `obs` = max(1, count of distinct calendar months with any analytics line in the H months before this one, household-wide). Fires if hasHistory ∧ category seen in ≥ min(2, obs) earlier months ∧ avg > 0 ∧ cur×100 ≥ avg×150 ∧ (cur−avg) ≥ 5% of this month's total spend. Top 2 by absolute extra. H = 3, 150, 2, 5 are household settings (packages/core/src/settings.ts:52-72).
- Evidence: IS:73-98 (query), IS:234-265 (rule), settings.ts:52-56,72.
- Flaws:
  1. A partial earlier month counts as a whole month (IS:82-85, 111-116: `count(DISTINCT date_trunc('month', posted_on))`). A person who imports a statement starting on the 20th gets `avg` divided by a month with 10 days of data, so the "usual" is understated and a normal month looks like a rise. The file header (IS:7-8) claims the opposite.
  2. One earlier month is enough: `min(insightRiseMinMonths, monthsOfHistory)` = 1 when only one prior month exists (IS:246). A single month is not a "usual".
  3. Mean of same-days sums, not median. Budgets use a median (BS:167) so the same household gets two different "typical" figures. One big prior-month purchase (a laptop in Shopping) inflates the mean and hides real rises.
  4. 3-month window and no year-on-year anywhere (grep: no "diwali", "festival", "advance tax" logic outside the category catalogue). Every October Gifts, Gold, Clothes, Travel "rise"; April insurance and school fees are skipped only because of the `avg > 0` guard, not because they are understood as seasonal.
  5. Leaf category only (IS:92 groups by c.name). Re-categorising a payee from "Restaurants" to "Cafes" produces a false rise and a false fall.
  6. Uncategorised spend can never rise (IS:238 filters `r.name`), and nothing checks how much spend is uncategorised before talking about categories. If 40% is uncategorised, every category claim is on a partial picture.
  7. Foreign-currency lines without a rate silently excluded (see shared facts).
- Severity: High.
- Verdict: keep, but rebuild: ≥3 full months, median, YoY for seasonal categories, categorisation-coverage gate. Merge with N-009 into one "category pace" feature.

### N-002 Biggest expense of the month
- Status: available. Tone: info.
- Formula: largest single outgoing row among `transactions` where `in_analytics AND NOT is_split AND NOT is_transfer AND amount<0` since the 1st (LIMIT 500, ORDER BY amount ASC). Fires if amount×100 ≥ spent × 20 (`insightBigPaymentSharePct`). Denominator `spent` is the analytics total (includes EMIs and SIPs) while the candidate set excludes transfers, so the share is understated.
- Evidence: IS:138-143, IS:267-278.
- Flaws: in most households this is rent, school fee or insurance every month, so the message "Your biggest expense this month was ₹X" repeats and has no action. Split purchases are invisible (`NOT is_split`). Not compared to the person's own history, so it never says "unusual".
- Severity: Low (noise).
- Verdict: remove as a standing insight. Replace with "unusually large vs your own last 12 months" and merge into N-001.

### N-003 New payee this month
- Status: available. Tone: info.
- Formula: payees (via `cleanPayee`, lower-cased) paid this month that do not appear among payees paid in the H=3 months before (LIMIT 20,000); fires for up to 2 payees whose month total ≥ 5% of month spend and only if hasHistory.
- Evidence: IS:176-184, IS:280-302.
- Flaws: quarterly, half-yearly and annual payees (insurance, school, CA, property tax, annual subscriptions) are "new" every time because the lookback is 3 months. UPI payments to individuals are new every time. Alert wording "had not in the 3 months before this one" is true but not meaningful. With only 1 prior month of data every payee outside it is "new". `merchant_id` is not used even though merchants exist.
- Severity: Medium (noise, trains people to ignore the feed).
- Verdict: merge into a single "unusual payments" card with N-002 and N-004, or remove.

### N-004 Possible duplicate charge
- Status: available. Tone: watch.
- Formula: over `transactions` in the last 30 days (`in_analytics AND NOT is_split AND amount<0 AND payee<>''`), group by (cleanPayee lower, amount, account_id); within a group find the tightest run of ≥2 dates within `duplicateChargeDays` (3). Top 3 by amount.
- Evidence: IS:168-175, IS:304-342, settings.ts:50.
- Flaws: no minimum amount. Two ₹20 chai payments in 3 days, two ₹150 metro recharges, two identical Swiggy orders, school fee for two children, and two identical SIP/EMI debits all trigger "may have been charged twice". The wording is an accusation against a merchant, so false positives cost trust. It stays visible for 30 days and cannot be dismissed (see N-017). A separate duplicate system exists for imports (`import_duplicates`, NOTIF:398-402,419-430), so the app has two definitions of "duplicate". Splits and transfers are not checked.
- Severity: High.
- Verdict: keep, but add a floor (e.g. ≥ ₹500 or ≥ 1% of monthly spend), skip merchants with a recurring pattern, add "not a duplicate" memory, and merge with the import-duplicate review into one concept.

### N-005 Price change on a recurring payment
- Status: available. Tone: watch.
- Formula: last 3 rows of `recurring_price_changes` effective in the last 60 days. A row is written when an auto-confirmed match for a `fixed`-strategy series differs from the stored amount by ≥ 1% (|paid − was|×100 ≥ was); the series amount is then overwritten with the new figure.
- Evidence: IS:146-153, IS:344-354, RS:190-206 (`notePriceChange`, RS:199), REC:300-336 (match score).
- Flaws:
  1. Direction ignored: a price *drop* is also titled "X went from A to B", tone watch, detail "Worth deciding whether it is still worth it", ask "Which of my subscriptions got more expensive?" (IS:345-353).
  2. Match tolerance is 7.5% of the *already updated* amount (`fixedBillToleranceBp` 750), so a vendor can raise by 7% repeatedly and each step is auto-confirmed (score ≥ 0.8, REC:335) then adopted as the new baseline. No cumulative change is ever shown.
  3. A USD/EUR subscription billed in INR moves every month with FX and will log a "price change" almost every cycle (unverified: depends on whether the series currency is the account's).
  4. No annualised impact (₹/year), which is the number a person would act on.
  5. Applies to any fixed series (rent, premium), but title/ask say "subscriptions".
- Severity: Medium.
- Verdict: keep; merge with N-012 into one "subscriptions" card that shows total, per-item change and annual impact, and that dismisses once acknowledged.

### N-006 Saving rate change
- Status: available. Tone: good when up, watch when down (the only `good` insight in the engine, IS:363).
- Formula: `now` = ⌊(income − (spent − invested)) × 100 ÷ income⌋ for this month so far; `before` = same with the monthly average of the same-days sums over H months. Fires if hasHistory ∧ income>0 ∧ avgIncome>0 ∧ day ≥ 7 ∧ |now − before| ≥ 8 points. `invested` = outflow rows of kind `investment_contribution`.
- Evidence: IS:356-370, IS:99-136 (query).
- Flaws:
  1. Not clamped. If only a small credit (interest ₹800) has arrived by day 8 while salary lands on the 25th, `now` = (800 − 40,000)×100/800 = −4,900%. The title would read "You are keeping −4900% of income, down from about 62%". Salary-day timing differences between months (1st vs 30th) swing the same-days income by ±100%.
  2. "Income" is any credit, so loan received, asset sale, deposit refund and reimbursements inflate it.
  3. EMI principal is treated as spending: for a CFA, the principal part is deleveraging (saving), only interest is a cost. EPF/NPS deductions never reach the bank so are missing (unverified: depends on whether the user records them).
  4. SIPs only count as invested if the transaction kind is `investment_contribution` (set for transfers into an investment account); a SIP debited straight to an AMC as a normal expense is counted as spending (unverified how kind is assigned on import).
  5. Business owners and freelancers have lumpy income; "so far this month" is meaningless for them.
- Severity: High.
- Verdict: keep one saving-rate feature (merge N-006 with N-014 and KPIs N-023/N-042). Compute on completed months or on a salary-aligned window, clamp, label "income" honestly.

### N-007 Idle cash
- Status: available. Tone: info.
- Formula: Σ balance of non-archived, non-excluded `bank` and `cash` accounts in the household currency > (average full-month spend over H months) × 12 (`insightIdleCashMonths`). Average = Σ outflow of earlier months in window ÷ obs.
- Evidence: IS:154-160, IS:372-383, settings.ts:70.
- Flaws: threshold 12 months is far above the usual 6-month emergency-fund guideline, so it almost never fires. When it does, the text ("the rest could be put to work") is generic and ignores money already earmarked for goals, sinking funds, upcoming advance tax or planned purchases, and business/GST money in the same account. Foreign-currency cash excluded silently (IS:158). `fullMonthSpend` includes EMIs and SIPs.
- Severity: Medium (generic advice, the exact thing the product should not give).
- Verdict: remove from Insights. Fold into Plan as an "emergency fund coverage" number (months of essential spend covered, after earmarks).

### N-008 Uncategorised transactions
- Status: available. Tone: info (rendered as "Did you know", Insights.tsx:33).
- Formula: count of transactions where `category_id IS NULL AND NOT is_transfer AND NOT excluded AND NOT is_split`, **all time**, visible accounts.
- Evidence: IS:161-166, IS:385-395; same count again at REP:~154 and shown as the "Needs a category" KPI (DASH `kpi-uncategorised`).
- Flaws: not date-bounded. A household that imports three years sees "4,812 transactions still need a category", which discourages starting. The count is a poor severity proxy: ₹40 of chai and ₹4 lakh of transfers count the same. The money value of uncategorised spend this month exists (BS:229 `uncategorisedSpentMinor`) and is not shown here. Because categorisation is the core promise, this is the single most important hygiene number and it is the least informative. Split rows with no category are not counted at all (`NOT is_split`).
- Severity: High (USP-critical).
- Verdict: keep, merge with KPI N-045 and the dashboard count; rebuild as a ranked worklist by ₹ impact with bulk accept of suggestions.

### N-009 Budget over
- Status: available. Tone: watch.
- Formula: lines from `computeBudgetMonth` with status "over", where over = `remaining < 0 OR free < 0`, free = available − spent − bills still reserved in that category (BUD:87).
- Evidence: IS:397-419, BUD:77-89.
- Flaws: a category is called "over its budget" before the money is spent, when unpaid reserved bills alone exceed the remainder (on day 1, a ₹30,000 rent bill reserved against a ₹25,000 Rent budget). The text lists names only: no ₹ overshoot, no days left, no pace projection. The "warning" tier (≥ 85%) is not used by any insight, so the person is only told after the breach, not while it can be changed. 85% is hard-coded (BUD:87, REP core `reports.ts:89`) despite the engine's "every threshold comes from the household's settings" (IS:6).
- Severity: Medium.
- Verdict: merge with N-001 into one "category pace" feature that projects month-end spend from the day-of-month curve.

### N-010 Payments that look like bills (confirm)
- Status: available. Tone: info.
- Formula: count of scheduled occurrences of active series that have a `suggested` allocation.
- Evidence: IS:196-202, IS:424-438; also the bell item `bill:<id>:confirm` (NOTIF:219-230).
- Flaws: no date bound; shown on Insights, Home and the bell for the same condition (three surfaces).
- Severity: Low.
- Verdict: remove from Insights; keep only in the bills inbox/bell.

### N-011 Overdue bills
- Status: available. Tone: watch.
- Formula: count and Σ(`COALESCE(expected_minor, series amount)`) of scheduled occurrences with `due_on < today AND due_on ≥ today − 60`, series active, kind in (bill, subscription, installment), household currency, no confirmed/suggested allocation.
- Evidence: IS:186-195, IS:439-448.
- Flaws: three different "overdue" definitions: this one ignores `snoozed_until` and `grace_days`; HOME:75-85 respects snooze only for non-overdue rows (an overdue row ignores snooze, HOME:81); NOTIF:117-118 respects snooze but not grace. `derivedState` (RS:77-89), the version that knows grace, is used only by routes/recurring.ts:475,515. A bill paid in cash or from an account that is not imported stays "overdue" until manually marked. Foreign-currency bills silently omitted.
- Severity: Medium.
- Verdict: merge. One shared overdue query used by home, bell and bills page; drop it from Insights.

### N-012 Subscriptions total
- Status: available. Tone: info.
- Formula: Σ `monthlyEquivalentMinor(amount, schedule)` over active series with kind = subscription, household currency. Title: "N subscriptions cost about ₹X a month".
- Evidence: IS:203-208, IS:450-465, REC:207-247.
- Flaws: always shown when any subscription exists, never changes, cannot be dismissed. `detectSuggestions` labels any detected *monthly* or *annual* outgoing series "subscription" (RS:398-402), so an accepted rent, EMI, electricity or insurance series becomes a "subscription" and inflates the total (the demo test asserts 1,067 for three streaming apps, which hides this). The line "Worth a look for anything you no longer use" is generic. Foreign-currency subscriptions are omitted so the figure understates.
- Severity: Medium.
- Verdict: merge with N-005; show only on change, with per-item cost and last used/last paid; fix kind assignment (N-104).

### N-013 Goal date approaching
- Status: available. Tone: info.
- Formula: the single nearest active goal with `target_date` within 60 days (LIMIT 1); no progress computed. Text: "Check that the money set aside is on track."
- Evidence: IS:209-216, IS:467-478.
- Flaws: does not answer the question it raises. `potStatus` already computes "behind/overdue/needed per month vs pace" and the bell uses it for sinking funds (NOTIF:369-395); goals get no such check. Sinking funds and goals are two models and this insight sees only goals.
- Severity: Medium (generic).
- Verdict: remove as written; replace with the pot status (behind pace by ₹X/month) and merge with sinking-fund alert N-069.

### N-014 Overspending ("You have spent more than came in this month")
- Status: available. Tone: watch.
- Formula: `income > 0 ∧ (spent − invested) > income ∧ day ≥ 7`. Absolute test; no comparison with the person's pattern.
- Evidence: IS:480-491.
- Flaws: fires every month for anyone paid late in the month who has any small credit by day 7 (`income > 0` is satisfied by ₹100 interest), until salary arrives. Includes EMIs and SIPs in "spent". Same root issue as N-006 and the no-budget "left to spend" (N-034).
- Severity: High (false alarm on a predictable schedule).
- Verdict: merge into N-006; only evaluate against expected income (recurring income series) or completed months.

### N-015 Ordering and cap
- Evidence: sort by tone `watch < good < info` with insertion order as tiebreak (IS:493-495); home shows the first 6 (HOME:293).
- Flaws: no ranking by money impact or urgency. Insertion order places rise, duplicate, price, saving-rate, budget, overdue, overspending in that order, so overdue bills can be cut from the home card by earlier, lower-value watch items. Only one `good` insight type exists, so the feed is almost entirely negative, against the product's stated aim of positive reinforcement.
- Severity: Medium.
- Verdict: keep one ranking function (₹ impact × urgency × confidence).

### N-016 Tone words and labels
- Evidence: Insights.tsx:30-34 and HB:~266-270 map tone to "Good news / Worth a look / Did you know".
- Flaws: "Did you know" is applied to tasks (uncategorised, confirm payments, subscriptions, goal date). Wording is otherwise not shaming and mostly hedged, which is good. Titles state conclusions ("charged twice") more strongly than the evidence supports.
- Severity: Low.
- Verdict: split info into "To do" and "For your information".

### N-017 No dismiss, snooze, or feedback on insights
- Evidence: Insights.tsx has Ask and Open buttons only; stable ids exist (`rise-<name>`, `dup-<name>-<amount>`) but no state table is used for them (the bell has `notification_state`, NOTIF:465-511).
- Flaws: every false positive reappears on every load for as long as its condition holds (duplicates: 30 days; price change: 60 days; subscriptions total: forever). No "this is wrong" signal feeds back to thresholds, so the app cannot learn that a payee pair is not a duplicate.
- Severity: High.
- Verdict: keep as a cross-cutting feature; implement once for all insight types.

### N-018 No data-completeness gate
- Evidence: nothing in IS reads `statement-reality-service` or last-import dates.
- Flaws: if the user imported the bank account but not the credit card (or only to the 15th), saving rate, overspending, idle cash and category rises are computed on partial data with full confidence. This is exactly the "wrong import hampers the entire product" risk. Also no gate for foreign-currency lines dropped without a rate.
- Severity: Critical.
- Verdict: add a shared "confidence" input (account freshness, uncategorised share, FX gaps) and suppress or soften insights below a threshold.

### N-019 Baseline engine (history window, same-days comparison)
- Formula: windows `[month start − H months, month start)`, `d = today's day-of-month`, same-days sums, divide by months-with-data (IS:81-96, IS:111-136).
- Flaws: see N-001 (1)-(3). Month-length and payday effects are only partly handled by "same days": rent on the 1st and EMIs on the 5th land in or out of the window depending on the day the person opens the app.
- Severity: High.
- Verdict: one shared baseline service (median of completed months, optional YoY, payday-aware), used by N-001/N-006/N-014 and the home trend N-038.

### N-020 Evidence and "ask" fields
- Evidence: each insight has `evidence` and `ask` (IS:22-30); tests assert evidence length only (apps/api/test/home.test.ts:193-199, assistant.test.ts:229-235).
- Flaws: evidence is a restatement of the rule, not the data (it does not list the transactions that triggered it, e.g. which two payments are the duplicate). Tests check that evidence exists, not that it is correct.
- Severity: Low.
- Verdict: keep; make evidence link to the exact transactions.

---

## B. Home screen numbers (`/api/home`, `HomeBlocks`, `Dashboard`)

### N-021 Received this month
- Formula: Σ analytics amount > 0 from the 1st to today (HOME:48).
- Flaws: any credit counts as received (see shared facts). Not tied to recurring income expectations.
- Severity: High. Verdict: keep; split "income" from "other credits".

### N-022 Spent (total) this month
- Formula: −Σ analytics amount < 0 from the 1st (HOME:49), includes EMIs, SIP transfers, cc spend; excludes one-time.
- Flaws: three different "spent" numbers appear on one screen: "Spent this month" (KPI, total), "Spent in budgets" (Left to Spend), and `everydaySpentMinor` (HOME:255, not shown in the code read). No single label explains the difference.
- Severity: Medium. Verdict: merge naming; one definition with a visible breakdown.

### N-023 Kept / Saved
- Formula: `received − (spent − invested)` (HOME:143). Labelled "Saved this month" (DASH KPI), "Kept" (Reports, FY table), "keeping X% of income" (N-006). Dashboard cashflow chart caption uses `(Σincome − Σexpense)/Σincome` without the investing adjustment (DASH:235).
- Flaws: four names for one thing, and one place that computes it differently. Loan principal is spent.
- Severity: High. Verdict: merge. One definition, one name, with "saved" (investments + principal) and "kept (cash)" shown separately.

### N-024 Invested this month
- Formula: −Σ amount<0 where kind = `investment_contribution` (HOME:57-58). Only exists for transfers into investment accounts. Unverified: SIPs paid directly to an AMC.
- Severity: Medium. Verdict: keep.

### N-025 Loan payments this month
- Formula: −Σ amount<0 where kind = `loan_payment` (HOME:59-60). Not split into principal and interest.
- Severity: Medium. Verdict: keep; add principal/interest split from the loan schedule.

### N-026 Everyday spent
- Formula: `spent − invested − loanPayments` (HOME:255).
- Severity: Low. Verdict: keep; it is the most honest "lifestyle spend". Surface it.

### N-027 Bills still to pay
- Formula: unpaid scheduled occurrences of kinds bill/subscription/installment, home currency, due in the current month, plus all overdue; no confirmed allocation (HOME:145-180). In budget mode: Σ `billsReservedMinor` of budget lines instead (HOME:216).
- Flaws: definition changes with budget mode. Foreign-currency bills omitted from the sum but counted in windows (HOME:187 increments `count` before the currency check).
- Severity: Medium. Verdict: keep; fix the count/sum mismatch.

### N-028 Spent in budgets
- Formula: Σ `spentMinor` over budget lines (HOME:215). Verdict: keep.

### N-029 Spent outside budgets
- Formula: `unbudgetedSpentMinor` (BS:~226), shown only as a footnote (HB:143-148). **Not subtracted** from Left to Spend in budget mode (HOME:221-223).
- Severity: High. Verdict: see N-034.

### N-030 Uncategorised spent
- Formula: `thisSpend.unbudgeted.get(null)` (BS:229); subtracted from Left to Spend (HOME:220-223).
- Flaws: this money is real, but it is also double-visible inside "outside budgets" in some paths (unverified). Good that it is subtracted; inconsistent that categorised-but-unbudgeted is not.
- Severity: Medium. Verdict: keep.

### N-031 One-time purchases
- Formula: −Σ amount<0 where kind = `one_time`, not excluded, not transfer, this month (HOME:128-133). Shown as a footnote "not counted in these figures".
- Flaws: one-time is a manual tag; there is no suggestion for outliers, so a ₹2 lakh purchase not tagged skews every average (N-001) and Left to Spend. Tagged ones disappear from baselines permanently, which also removes real recurring-but-lumpy costs.
- Severity: Medium. Verdict: keep; add outlier suggestion.

### N-032 Other bills to pay (not in a budget)
- Formula: `stillToPay − countedBills` (HOME:265). Footnote only (HB:157-163).
- Flaws: it is money that must go out and is **not** subtracted from Left to Spend (comment HOME:257).
- Severity: High. Verdict: see N-034.

### N-033 Pending payable hold-back
- Formula: if setting `pendingInLeftToSpend` then Σ outstanding payable items due by month end (HOME:104-117, 212-213).
- Flaws: off by default (unverified), so promises to pay people are not held back.
- Severity: Low. Verdict: merge into bills-to-pay.

### N-034 Left to spend
- Status: available. Described as "the one number most people open the app for" (HB:80).
- Formula: with budgets: `Σ freeMinor − uncategorisedSpent − holdBack`, where free = budget + rolled-in − spent − bills reserved, per line. Without budgets: `received − spent − stillToPay − holdBack` (HOME:208-223).
- Evidence: HOME:208-223, BUD:77-89, HB:81-176.
- Flaws:
  1. Budget mode ignores categorised-but-unbudgeted spending and unbudgeted bills (N-029, N-032). Rent with no Rent budget can leave "Left to spend" at ₹30,000 with ₹25,000 unpaid. Disclosed only in small footnotes.
  2. A budget is a plan, not cash. It can show money left that the bank balance does not have. No `min(budget left, available cash)`.
  3. No-budget mode: `received` is ~0 until salary lands, so the figure is negative for most of the month for late-paid households and shows red "You are over for the month" (HB:96-100).
  4. The definition silently switches when the first budget line is added (`basis`), so the number jumps with no explanation.
- Severity: High.
- Verdict: keep as the hero number but rebuild: cash-aware, includes all committed money, and stable across modes.

### N-035 Progress bar under Left to Spend
- Formula: `used = spentMinor + stillToPayMinor`; `usedPct = min(100, used×1000/envelope)/10`; width `max(usedPct, 2%)` if used > 0 (HB:84-88, 117-123).
- Flaws: inherits N-034. Verdict: keep (merge with N-034).

### N-036 Overdue count and amount
- Formula: overdue occurrences in the 60-day lookback, pays-kinds, home currency (HOME:171-178).
- Flaws: third definition of overdue (N-011). Shown as a banner in Coming Up (HB:189-200) and as a KPI (DASH `kpi-overdue`) and as an insight and in the bell: four surfaces.
- Severity: Medium. Verdict: merge into one source and surface.

### N-037 Coming up: 7 / 30 / 60 day windows
- Formula: for each non-overdue occurrence due within 60 days (snoozed ones excluded, HOME:81): `d = days to due`; for each window with `d ≤ limit`: count++, payMinor += amount if pays-kind and home currency, receiveMinor += amount if kind income (HOME:150-202). List capped at 40 (HOME:291), UI shows 5 (HB:240).
- Flaws: count includes foreign-currency items that the sums omit; income is only what the user set up as a series; annual/insurance/tax outflows appear only 60 days ahead, too late to plan advance tax or a premium; no "projected balance after these" (the number a person actually needs).
- Severity: Medium. Verdict: keep; add projected balance and 90-day horizon option.

### N-038 Month-on-month trend arrows (received / spent)
- Formula: `(now − prevSameDays)/prevSameDays` where prev = last month up to the same day (HOME:52-54, DASH:531-540); null before day 7 (`reliable`, HOME:263).
- Flaws: one previous month only; payday jitter; arrow colour semantics assume up-income is good, up-spend is bad (DASH:162,179). Verdict: merge into N-019.
- Severity: Medium.

### N-039 Pending (owed to / by you)
- Formula: Σ(amount − settlements) per direction for open items in the household currency, plus counts and overdue (HOME:104-117, 294-299).
- Severity: Low. Verdict: keep.

### N-040 Sinking funds block
- Formula: `percent = min(100, saved/target×100)` for up to 4 active funds (HOME:118-125, 300-307).
- Flaws: percentage only; no pace or date, which the bell calculates separately (N-069). Verdict: merge with N-069.
- Severity: Low.

### N-041 Setup checklist
- Formula: counts of accounts, transactions, budgets, bills, goals, members; steps done if count > 0 (HOME:87-103, 308-328).
- Flaws: "Bring in transactions" is done after one transaction. Not tied to data quality (statement coverage, categorisation). Verdict: keep, link to N-018 confidence.
- Severity: Low.

### N-042 KPI: Savings rate
- Formula: `savingsPct = saved×1000/income/10` (DASH:90); green when ≥ 20 (hard-coded, DASH:197).
- Flaws: hard-coded 20; same issues as N-006; "No income yet" until first credit. Verdict: merge into N-023/N-006.
- Severity: Medium.

### N-043 KPI: Due in 7 days
- Formula: `windows.d7.payMinor` and count (DASH ~200). Same as N-037. Verdict: merge.
- Severity: Low.

### N-044 KPI: Overdue
- Same as N-036. Verdict: merge. Severity: Low.

### N-045 KPI: Needs a category
- Formula: all-time uncategorised count (REP:127-133, 232). Same as N-008. Verdict: merge.
- Severity: High (USP).

---

## C. Charts

### N-050 "Money in and out" bar chart (3/6/12 months)
- Formula: per month `income` = Σ amount>0, `expense` = −Σ amount<0, `invested`, `loans`, `kept = income − (expense − invested)`, for months from `lastMonths(today, n)` up to today (REP:117-229). Months without data are zero.
- Flaws: current month is partial and plotted next to complete months; includes EMIs and SIPs in expense; "income" is any credit; no income trend or average line.
- Severity: Medium. Verdict: keep; mark current month as in progress.

### N-051 Chart caption ("you spent less than you earned each time")
- Formula: rows = months with any income or expense; `over` = months where expense > income; `keptPct = (Σincome − Σexpense)/Σincome` (DASH:230-285, 235).
- Flaws: the current partial month counts. On day 10 with salary due on the 25th the caption warns "Spending ran ahead of income in 1 of the last 6 months" in the warning colour. `keptPct` ignores the investing adjustment so it disagrees with the Saved KPI directly above it. 10% hard-coded for the green state (DASH:269).
- Severity: High (false alarm and inconsistent number on one screen).
- Verdict: fix (completed months only, shared "kept" definition).

### N-052 "Where it went" donut
- Formula: top 12 categories by month spend from `analytics_lines` amount<0, null category shown as "Uncategorised", plus "Everything else" = month expense − listed (REP:134-141, 213-217; DASH:84-110, 348-358).
- Flaws: leaf categories, no roll-up to parent (Food = Groceries + Restaurants + Cafes shown as 3+ slices); EMIs and SIP transfers appear here as spending, and unless categorised they inflate "Uncategorised" (unverified whether loan/SIP transfers get a category automatically); charts total includes categories the person has not reviewed.
- Severity: Medium. Verdict: keep; roll up with drill-down; separate "commitments" (EMI, SIP, rent) from "lifestyle".

### N-053 Sankey "Where this month's money flowed"
- Formula: source = max(received, spent); targets = up to 8 category slices (+ bucket) and "Kept" = received − spent if > 0 (charts-flow.tsx:140-190, DASH:360-371).
- Flaws: when spend > income the source is relabelled "Money out" and the shortfall (funded from savings or credit) is invisible. Same inputs as N-052, so no new information. Table fallback exists (good for accessibility).
- Severity: Low. Verdict: merge with N-052 or remove (duplicates the donut).

### N-054 "What you own" donut
- Formula: positive home-currency balances by kind (bank+cash, investments, property, vehicles/other) plus wealth breakdown lines other than "accounts"; centre = assets (DASH:288-346).
- Flaws: slices are percentages of the sliced subtotal, not of assets; a positive balance on a credit card or loan account (overpayment) is dropped from the donut but included in assets. Net worth maths lives in `netWorth` by sign (packages/core/src/reports.ts:106-115); not audited further here (wealth-service.ts not read).
- Severity: Low. Verdict: keep.

### N-055 Accounts list and N-056 Latest activity (last 8)
- Formula: balances per account; `ORDER BY posted_on DESC, id DESC LIMIT 8` (REP:~160-170).
- Flaws: latest activity shows posted rows regardless of category or review state; no "needs review" cue. Verdict: keep.
- Severity: Low.

---

## D. Alerts (`/api/notifications`, the bell)

State engine and shared facts: feed is derived per request (NOTIF:83-463); per-user state read/dismissed/snoozed lives in `notification_state` (NOTIF:465-511). Lookahead settings: `alertLookaheadDays` 30, `alertShortLookaheadDays` 7, `alertPastDays` 30, `alertSoonDays` 7. Severity function: past due → urgent, ≤ soon days → soon, else info (NOTIF:96).

### N-060 Bill due / overdue / looks paid
- Formula: scheduled occurrences of active non-income series with `due_on ≤ today + notify_days` and `≥ today − 60`, not snoozed; key `bill:<id>:confirm|overdue|due`; "confirm payment" when a suggested allocation exists (NOTIF:99-122, 216-231).
- Flaws: `LIMIT 40`; keys change with state, so dismissing "due" does not dismiss "overdue" (defensible). Grace days ignored (N-011). Amount shown is the series amount, not `expected_minor`.
- Severity: Medium. Verdict: keep as the single bills alert; drop from Insights.

### N-061 Free trial ending
- Formula: series with `trial_ends_on` between today and today+7; severity soon if ≤ 7 else info (NOTIF:123-130, 232-245). Good, specific, actionable. Severity: Low. Verdict: keep.

### N-062 Document expiry
- Formula: documents with `expiry_on` in [today − 30, today + 30], LIMIT 20 (NOTIF:131-142, 246-259). Past-due items stay urgent for 30 days. Severity: Low. Verdict: keep.

### N-063 Passport / licence expiry
- Formula: people with expiry in [today − 30, today + 60] (NOTIF:143-153, 260-273). 60-day lead is short for a passport renewal; fine for a licence. Severity: Low. Verdict: keep; make lead time per document type.

### N-064 Goal target date
- Formula: active goals with date in [today − 30, today + 30]; amount shown = target, not shortfall (NOTIF:154-163, 274-287). Severity: Low. Verdict: merge with N-013/N-069.

### N-065 Policy premium due
- Formula: `next_due_on` within window, hidden if the same premium already exists as a bill (title match `"<name> premium"`, NOTIF:288-308). Title-string deduplication is fragile (a renamed bill duplicates). Severity: Low. Verdict: keep; dedupe by `policy_id`.

### N-066 Policy cover ending
- Formula: `ends_on` in [today, today + 60] (NOTIF:309-322). Severity: Low. Verdict: keep.

### N-067 Pending item due
- Formula: open pending items with `due_on ≤ today + 7` (NOTIF:192-207, 324-337). Severity: Low. Verdict: keep.

### N-068 Holding maturity
- Formula: held/pledged holdings maturing in [today − 30, today + 30] (NOTIF:208-212, 338-351). FD/bond maturity alert at 30 days is late for reinvestment decisions. Severity: Low. Verdict: keep.

### N-069 Sinking fund behind pace / past date
- Formula: `potStatus(target, saved, targetDate, added in last goalPaceDays scaled to 90)`; alert if behind or overdue; key includes year-month so it reappears monthly (NOTIF:352-395).
- Flaws: real arithmetic (needed per month vs actual) — the model N-013 should copy. Pace scaling `added × 90 / goalPaceDays` is a linear extrapolation of a short window. Severity: Low. Verdict: keep; make it the one goal/fund pace alert.

### N-070 Refund match suggestions
- Formula: count of `refund_links` in state suggested; key `review:refunds:<count>` (NOTIF:398-418). The count is in the key, so a dismissed "3 credits may be refunds" returns when it becomes 4. Severity: Low. Verdict: keep; key on state not count.

### N-071 Imported rows may already exist
- Formula: count of open `import_duplicates` (NOTIF:419-430), severity soon. Overlaps N-004. Severity: Medium. Verdict: merge with N-004.

### N-072 Assistant proposals waiting
- Formula: count of `action_runs` status proposed for this user (NOTIF:164-168, 432-445); count in key (same issue as N-070). Severity: Low. Verdict: keep.

### N-073 Reminders
- Formula: reminders not done with `due_on ≤ today + 1`, visible to user (NOTIF:169-175, 446-459). Severity: Low. Verdict: keep.

### N-074 Reminder repeat and "done"
- Formula: done advances `due_on` by 7 days / `+ interval '1 month'` / `+ interval '1 year'` once (NOTIF:590-607).
- Flaws: monthly repeat drifts (31 Jan → 28 Feb → 28 Mar forever). Marking a long-overdue repeating reminder done advances only one period, so it stays overdue and reappears. Severity: Medium. Verdict: fix (advance from anchor day, loop until future).

### N-075 Notification state engine
- Flaws: snoozed rows reappear when `until ≤ now` (NOTIF:480); cleanup after 120 days. Key design determines whether dismiss sticks (N-070/N-072). No per-category mute. Severity: Low. Verdict: reuse for insights (N-017).

### N-076 Absence: no statutory or tax calendar
- Evidence: the feed's kinds are bill, trial, document, person, goal, proposal, reminder, policy, pending, holding, fund, review (NOTIF:18-32). No advance-tax instalments (15 Jun/Sep/Dec/Mar), ITR due date, GST return dates for business books, 80C year-end, credit-card statement dates beyond recurring bills, EPF/PPF yearly deposit. The category catalogue knows "Advance tax" and "Festivals" (categoryCatalogue.ts:274,295) but nothing consumes them. README lists tax guidance as Roadmap.
- Severity: High for the stated Indian-household audience. Verdict: add (as a small rules table, not advice).

---

## E. Reports and exports

### N-080 Reports totals cards (Income / Spending / Kept)
- Formula: sums of the dashboard cashflow rows for 3/6/12/24 months, kept = Σ keptMinor (Reports.tsx:17-30, 84-104). Includes the partial current month. Same definition issues as N-023. Severity: Medium. Verdict: keep; merge with N-050.

### N-081 Dashboard data (`/dashboard`)
- Formula: per month income/expense/invested/loans (REP:126-140), category totals for the current month top 12 (REP:141-152), uncategorised count (REP:153-158), recent 8, wealth (computeWealth). Severity: see N-050/N-052/N-088. Verdict: keep.

### N-082 Financial-year table
- Formula: 12 months from `fiscalYearStartMonth` (April for India by default setting, unverified default), per month income, expense, invested, loans, kept (REP:27-115).
- Flaws: current year includes future months as zeros in the table; the closing line "The year before kept X from Y of income" (Reports.tsx:173-176) compares a full previous year with a part-year current one if read side by side. Not a tax report: no 80C/80D, interest income, capital gains, or advance-tax paid, so it cannot support ITR preparation. Severity: Medium. Verdict: keep as cash-flow; build separate tax summary (roadmap).

### N-083 Previous-year line
- Evidence: REP:104-114 returns `previous.totals` for the prior full year. Verdict: keep; show year-to-same-date.
- Severity: Low.

### N-084..N-086 Exports (`transactions.csv`, `transactions.xlsx`, `backup.json`)
- Evidence: export.ts:95,106,145. Not read in depth (unverified). Verdict: keep; `backup.json` vs the sealed backup in backup-service are two backup concepts, merge naming.
- Severity: Low (unverified).

### N-087 Net worth
- Formula: assets = Σ balances ≥ 0, liabilities = Σ −balance < 0, sign decides (packages/core/src/reports.ts:106-115); wealth-service not audited. Verdict: keep.
- Severity: Low.

### N-088 Spending by category (report)
- Same as N-052.

### N-089 Uncategorised count (report)
- Same as N-008/N-045.

---

## F. Budget engine feeding the numbers

### N-090 Spend attribution up the category tree
- Formula: a payment counts against the nearest budgeted ancestor; no budgeted ancestor → unbudgeted (BUD:11-40). Parent's figure excludes children with their own budget. Sound; cycle-safe. Severity: Low. Verdict: keep.

### N-091 Net spend per (month, category)
- Formula: −Σ amount where `(category_id IS NOT NULL OR amount<0)`, income-kind categories excluded (BS:53-76). Refunds reduce category (clamped to zero only at budget level, BS:~79-84). Sound. Uncategorised credits are income, not offsets. Severity: Low. Verdict: keep.

### N-092 Budget line status
- Formula: available = budget + rolled-in; remaining = available − spent; free = remaining − bills reserved; ratio = spent×10000/available/10000 (9.9999 if available=0 and spent>0); status = over if remaining<0 or free<0, warning if ratio ≥ 0.85, else ok (BUD:77-89).
- Flaws: 0.85 hard-coded; "over" includes reserved bills (N-009). Severity: Medium. Verdict: make threshold a setting; show "committed" vs "spent" separately.

### N-093 Rollover
- Formula: carry = max(0, carry + budget − spent) month by month from `from_month` (BUD:51-60, BS:158). Never negative, so overspending is forgiven on the next month. Defensible; document it. Severity: Low. Verdict: keep.

### N-094 Typical month
- Formula: median of the previous `budgetHistoryMonths` (6) months of attributed spend, **months with zero spend excluded** (`filter(v > 0n)`, BS:167-172).
- Flaws: for an intermittent category (travel, medical) the median of non-zero months overstates a typical month. Severity: Low. Verdict: keep; include zeros or show frequency.

### N-095 Suggested daily spend
- Formula: `free ÷ (days left in month including today)`, 0 if free ≤ 0 (BUD:92-100). Uniform per day; ignores weekends and known upcoming non-reserved bills. Severity: Low. Verdict: keep.

### N-096 Unallocated income
- Formula: `expected_income − Σ budgets` when the person set expected income (BS:~226-235). Severity: Low. Verdict: keep.

---

## G. Recurring engine feeding bills, subscriptions and price-change insights

### N-100 Occurrence generation
- Formula: generate due dates from `tracked_from` to today + 75 days; weekend adjust optional (RS:105-129, REC:62-199). Severity: Low. Verdict: keep.

### N-101 Match score
- Formula: `score = 0.4·dateScore + 0.25·amountScore + 0.35·identity`, where dateScore = 1 − |offset|/(window+1); amountScore = 1 − diff/(allowed+1) (0.5 if allowed=0 and diff≠0); identity = 1 if merchant equal or payees alike (REC:285-333).
- Flaws: with identity=1 and date near, a charge at the very edge of the 7.5% tolerance still reaches ≥ 0.8 and auto-confirms (e.g. date 0.9, amount 0.1: 0.36+0.025+0.35 = 0.735; with date 1.0, amount 0.2: 0.4+0.05+0.35 = 0.80). So a payment 6% above expected on the due date auto-confirms. Severity: Medium. Verdict: keep; require amount closeness for auto-confirm.

### N-102 Auto-confirm vs suggest
- Formula: ≥ 0.8 confirm; ≥ 0.5 suggest (REC:335-336, RS:296). Hard-coded constants. Severity: Low. Verdict: keep.

### N-103 Recurring detection
- Formula: group by merchant or normalised payee + account + currency + direction; need ≥ 3 occurrences (2 for annual); median gap within a cadence band (weekly 6-8, monthly 27-34, quarterly 85-96, semi 175-190, annual 350-380); ≥ 75% of gaps consistent; ≥ 75% of amounts within 7.5% of median (REC:375-460).
- Flaws: festival-linked or irregular recurrences (Diwali gifts, annual puja) and variable utility bills fail the band test and are never found. Severity: Low. Verdict: keep.

### N-104 Kind assignment of detected series
- Formula: income if direction in; `subscription` if frequency is annual or monthly; else `bill` (RS:398-402).
- Flaws: every monthly outgoing (rent, EMI, electricity, maid) becomes a "subscription". This feeds N-012's total and the Subscriptions label. Severity: High (wrong label drives a user-facing number). Verdict: fix; assign by category/merchant type, default to "bill".

### N-105 Monthly equivalent
- Formula: `amount × paymentsPerYear / 12`, rounded half up (REC:207-247). Correct arithmetic. Severity: Low. Verdict: keep.

### N-106 Price-change recording
- Same as N-005 (RS:190-206).

---

## H. Assistant answers (beta, rule-based path)

### N-110 "Where do I stand" overview answer
- Formula: composes received, total spent, left to spend (budget/no-budget variant), and the titles of the first 2 insights (local-intent.ts:223-236).
- Flaws: drops evidence and ask; wording "after N of their bills still to pay" inherits N-034. Severity: Low. Verdict: keep.

### N-111 "How much did I spend on X"
- Formula: regex `(spend|spent|spending) ... (on|for|at) <term>` (local-intent.ts:101-103); runs `transaction.search` with `from: <this month>-01` (local-intent.ts:144-147); sums outgoing non-transfer matches and says "This month you spent ..." (local-intent.ts:362).
- Flaws (read from code, not executed): a question about "last month" or "this year" has the period words stripped from the term (line 103) and is answered with the *current month* total. Matching is on search text (payee/memo), not on category, so "how much on groceries" can miss the Groceries category (unverified: depends on `transaction.search`). Severity: High (a confident wrong answer).
- Verdict: keep, but parse the period and category properly or refuse when unsure.

### N-112 Bills and N-113 Budgets answers
- Formula: 7-day window and items; budget lines "spent of available (over / nearly used)" (local-intent.ts:238-290). Inherit N-037 and N-092. Severity: Low. Verdict: keep.

---

## Cross-cutting findings (what to fix first)

1. **Data completeness is never checked (N-018).** Every number assumes all accounts are imported and current. Critical for an import-first product.
2. **Income and kept are crude (N-021, N-023, N-006, N-014).** "Income" = any credit; EMI principal = spending; four names and two formulas for "kept". Several false alarms for late-salary households (N-006, N-014, N-034, N-051).
3. **Left to spend (N-034) can overstate** by omitting unbudgeted spend and unbudgeted bills in budget mode, and is not cash-aware.
4. **Baselines are weak (N-019).** Partial months counted as full, 3-month window, no seasonality, mean vs median mismatch, no YoY.
5. **No dismiss or feedback (N-017)** and a duplicate detector with no floor (N-004) mean false positives are permanent.
6. **Same fact, many definitions.** Overdue bills (N-011/N-036/N-060, four surfaces); duplicates (N-004/N-071); uncategorised count (N-008/N-045/dashboard); goals vs sinking funds (N-013/N-069); "spent" ×3 (N-022).
7. **Generic or non-actionable insights:** N-002, N-007, N-010, N-012, N-013. These are the ones to remove or fold.
8. **Mislabelled subscriptions (N-104)** corrupt N-012.
9. **No Indian statutory calendar (N-076)** though the catalogue knows the categories.
10. **Assistant period handling (N-111)** returns confident wrong answers.

Candidate end state (for the roadmap step): insights collapse from 14 to about 6 (category pace, unusual payment, subscriptions, saving rate, categorisation worklist, bills at risk), all driven by one baseline service, one "kept/income" definition, one overdue query, one confidence score, and one dismiss/feedback store.

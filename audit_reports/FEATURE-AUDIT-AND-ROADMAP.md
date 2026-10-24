# Feature audit and roadmap

Written 2026-10-23. Covers every atomic feature of Financiere, beta ones included, about 410 in all.

## How to read this

The atomic registers hold the full list. Each feature has an ID, status (available or beta), what it does, evidence at file and line, flaws, severity, and a verdict on whether it could be merged or removed.

| Register | IDs | Features | Covers |
|---|---|---|---|
| [FEATURES-categorisation.md](FEATURES-categorisation.md) | C-001 to C-053 | 53 | catalogue, reading payee text, rules, when a category gets assigned, screens |
| [FEATURES-import.md](FEATURES-import.md) | I-001 to I-060 | 50 | every format reader, review, duplicates, balance check, undo, transfers |
| [FEATURES-insights.md](FEATURES-insights.md) | N-001 to N-113 | about 110 | each insight, home number, chart, alert, report, budget and recurring rule, assistant answer |
| [FEATURES-money-core.md](FEATURES-money-core.md) | M-001 to M-170 | about 105 | accounts, transactions, FX, loans, goals, pots, wealth, investments, plan |
| [FEATURES-platform.md](FEATURES-platform.md) | P-001 to P-169 | 92 | scanning, security, backup, business books, assistant, setup, desktop shell |

IDs skip in places. Cite them as printed.

**What was and was not verified.** All five audits were done by reading the code. None of it was run. Three of the highest-impact claims were then checked directly in the code and held: there is no Dr/Cr handling in import, import never uses the category catalogue, and the desktop engine listens on a random port. Indian tax and cover-sizing points are marked "[verify with CA]" in the registers. Treat everything else as a strong lead that Phase 0 below turns into a proven fact or a dismissed one.

## What we are trying to achieve

A household should be able to answer three questions with numbers it trusts and almost no effort: where did the money go, am I okay, and what should I do next.

Every feature is judged against that chain: **trust, then understand, then decide.**

- **Trust** means the data in the books equals what the bank recorded. Import and categorisation live here.
- **Understand** means the numbers are shown correctly and in plain language. Insights, home and reports live here.
- **Decide** means the product suggests something specific to this person. The plan, goals and assistant live here.

A feature that does not serve one of the three is a candidate to merge or cut. A feature in the chain is only worth having if the step before it is solid. Today the first link is the weakest, which is why the order below starts there.

## The questions asked of every feature

First principles:
1. What job does it do, in one sentence, for a person who has never seen the app?
2. What is the smallest thing that does that job?
3. Does the job already happen somewhere else in the product, or elsewhere on the person's computer?
4. What must be true for its output to be correct, and does anything check that?

Five whys, always run until the answer is a cause that can be fixed:
1. Why does this exist? 2. Why does the person need that? 3. Why can they not get it a simpler way? 4. Why does it fail or confuse today? 5. Why was it built that way?

Plus, specific to this product:
- Does the person actually want this, or do we?
- What happens when the data is incomplete, late or wrong?
- Is it psychologically sensitive (debt, net worth, shortfalls, a spouse seeing it), and will the person accept it?
- Would a CA or CFA stand behind the figure?

## Deep dive 1: categorisation, the strongest selling point

**The job.** Turn "UPI-SWIGGY-8822@ybl" into "Food delivery" so every other feature has something to add up.

**First principles.** A category answers "what was this money for?" Four signals can answer it, in order of reliability:
1. What the person told us about this payee before.
2. A shipped dictionary of common Indian merchants and billers.
3. Keywords from the category catalogue.
4. Asking, ordered by rupee amount so the few rows that matter come first.

The quality measure is the share of rupees categorised correctly, not the share of rows. One wrong category on a 40,000 rupee payment matters more than fifty on tea.

**Five whys on why it is failing.**
1. Why do imported rows come in uncategorised? The import ignores the 282-category catalogue and no default rules ship.
2. Why does it never get better? A correction is not remembered. The learning table is filled only by the optional onboarding screen, and the "always categorise this payee like that" API has no screen calling it.
3. Why do people then stop fixing them? Editing any field, even a typo in a note, locks the category as hand-set, and the screen never shows whether a category came from a rule, a suggestion or the person.
4. Why can the rules not save it? Every rule has the same priority, so a broad "amazon" rule beats a later "amazon prime" rule silently. Deleting a category leaves rules pointing at a dead id.
5. Root cause: **there is no feedback loop.** A correction does not change future behaviour.

**What breaks the payee reading.** The audit ran real bank narrations through the cleaner. "Payment from Ph" became "Ph", IMPS P2A became "P2a", a BESCOM bill became "Bpay", an ATM withdrawal in Pune became "Pune", Paytm Wallet became "Wallet". And the cleaned name is not what rules or learned hints use, so the same merchant is a different key on different banks.

**Design rule.** One correction fixes every similar row, with a visible preview ("also fix these 14?"), and that choice outranks everything shipped.

**Gaps a CA would raise.** No tax-head attribute (80C, 80D), no business versus personal, no capital versus revenue, and EMI spread across five categories with no principal and interest split. These are not for now. They need the loop first, because tax tags on top of an unreliable category only multiply the errors.

**Person's side.** Categorising is the chore people quit over. Acceptance rises if the first import is already mostly right, the person is asked about the few large unknowns only, and every automatic choice says where it came from and is one click to change.

## Deep dive 2: import, where a wrong row damages everything

**The job.** Make the books equal the bank's record.

**First principles.** There is one test that proves any statement imported correctly in any format: **opening balance plus the sum of the rows equals the closing balance.** It catches a wrong sign, a dropped row, a double count and a wrong date range. Today the balance column is discarded at commit (I-015), so nothing is ever proved.

**Five whys on why wrong data gets in.**
1. Why can a debit appear as income? Dr/Cr flag columns are not supported (I-008), and cards have no sign control on the main page (I-009, I-033).
2. Why is it not noticed? Six formats show only totals before commit, never rows (I-026), and scanned statements skip the "does it add up" check (I-050).
3. Why do PDFs lose rows? Wrapped rows are dropped and their text folded into the next row's amount (I-033).
4. Why do OFX imports double count? The closing balance becomes the opening balance and the balance view adds every transaction with no date filter (I-028).
5. Root cause: **there is no common import contract.** Four amount parsers, two screens and two commit paths each decide what "correct" means (I-056 to I-058), and the core has no tests for mapping, dates, duplicate keys or the balance check (I-059).

**Also dangerous.** Undo is one click with no confirmation and deletes manual entries the import absorbed (I-024). Transfer pairing excludes both legs from spending before anyone confirms (I-041). Categories collapse when same-named ones sit under different parents, and the first row's sign decides income versus expense (I-023).

**Design rule.** No commit unless the statement reconciles, or the person sees the difference and chooses to accept it. Every format shows every row before commit, with signs visible.

**Person's side.** An import that says "matches your statement to the rupee" earns more trust than any insight. An import that cannot reconcile should say so plainly and offer to continue anyway, not hide the gap.

## Deep dive 3: insights, what we present

**The job.** Say one true thing about this person's money that they would act on.

**First principles.** A good insight is true, about this person's numbers, actionable, shows its evidence, and does not shame. A claim needs enough data to be a claim, and the data must be known to be complete.

**Five whys on why they mislead.**
1. Why a confident wrong number? Nothing checks that imports are complete or current (N-018, critical).
2. Why a wrong "usual"? A partial first month counts as a full month, one prior month is accepted as a baseline, and there is no year-on-year view for festivals or the April cycle (N-001, N-019).
3. Why false alarms? Income is any credit, so a late salary produces "−4900% of income", "spent more than came in", a red negative Left to Spend (N-006, N-014, N-034, N-051).
4. Why noise? Duplicate-charge alerts have no minimum amount and cannot be dismissed (N-004, N-017). Every monthly payment is labelled a "subscription" (N-104).
5. Root cause: **insights read raw transactions with no idea how good the data is or whether a period is complete.**

**Also wrong.** Left to Spend in budget mode ignores unbudgeted spending and bills (N-034). The assistant answers "last month" with this month's figures (N-111). "Overdue" is defined four ways and "kept" has four names. There is no Indian tax calendar (N-076), and about 14 insight types can collapse to about 6.

**Design rule.** A data-quality gate before any claim: stale or incomplete imports mean the insight says "your data ends on the 14th" instead of a number.

**Person's side.** These are the most sensitive screens. Debt, net worth and shortfalls trigger anxiety and defensiveness, especially in a shared household. The tone should be calm and factual, good news first, and nothing should tell the person off. Net worth and shortfall views should be easy to hide.

## Other flaws that matter

**Money core** (full list in the register):
- Goals double count. Two goals on one account with no earmark each claim the whole balance (M-061, M-067).
- The plan projects growth at the target mix's return from month one, not the mix actually held, ignores tax, and shows one path (M-142, P-147).
- Foreign-currency lines with no rate are silently dropped from totals, and the desktop engine registers the rate refresh disabled (M-041, M-044).
- Capital gains classes are not safe as tax figures: all mutual funds are one class, bonus shares are treated like splits, no exemption or grandfathering (M-045, M-109, M-110). A CA must confirm.
- Reconciliation posts an excluded "Balance adjustment" that would mask a missing or duplicate import (M-008).
- An account's currency can be edited after it has transactions, and opening balances have no sign check (M-001, M-004).
- The same asset can be entered four ways (M-083, M-088), and "months to save" has three formulas (M-066, M-073, M-075).

**Platform and trust:**
- A sole owner who forgets their password has no recovery path (P-005).
- Backup is manual and silently skips unreadable files (P-050, P-051).
- "Private" accounts are not private from the owner because the owner-only backup includes them (P-025).
- Investment prices are typed by hand, so net worth goes stale silently (P-144). Alerts never leave the app (P-120).
- GST has no credit or debit notes, place of supply is a manual checkbox, and the net payable counts all purchase tax as claimable (P-082 to P-084).

**From this session's own work:**
- The desktop engine listens on a random port each launch (P-108). Browser-stored preferences and half-finished setup are tied to that address and would reset on every launch. Confirmed in the code.
- One key signs updates, the integrity manifest and licences, and it is not password-protected (P-168). The licence is not tied to a person or machine (P-167). The licence dialogs were never run on a release build (unverified).
- The pre-migration database copies are not removed when a household is erased (P-053). This is a bug in my own change.
- "Nothing is sent anywhere" is no longer strictly true, because the update check contacts GitHub (P-164).

## What to merge or cut

About 10 merge groups. The main ones, from the platform and insights registers:
- Alerts, the bell, Coming up and Bills due are four views of one thing.
- Goals, pots, sinking funds and pending items are one concept with several names.
- Properties belongs inside Accounts.
- On desktop, cut passkeys, SSO, API keys, the devices list, 11 of the 13 themes, and the lease reader. These make sense for a hosted product, not a single-computer app.
- Collapse about 14 insight types to about 6.

Cutting is the cheapest simplification there is. It should happen alongside the fixes, not after.

## Roadmap

Sized small (days), medium (a couple of weeks), large (a month or more). Order is by the cost of being wrong: silent data corruption first, then wrong guidance, then everything else.

**Phase 0: prove it (small).** Turn the strongest claims into failing tests on real statements before changing anything. The list: Dr/Cr, card sign, PDF wrapped rows, OFX double count, undo deleting manual entries, reconciliation adjustment, goals double count, FX missing rates, partial-month baseline, late salary, and the payee cleaner on a corpus of real narrations. Needs real, anonymised statements from at least three banks. Anything that does not fail the test is dismissed here.
Also in this phase: a fixed desktop port with a fallback, removal of backups on erasure, and the pending release decision.
*Exit:* a written list of confirmed defects, each with a failing test.

**Phase 1: import integrity (large).** One import contract (rows, opening balance, closing balance, period). A reconciliation gate. Every format shows every row. Dr/Cr and card sign support. Fix the PDF wrapped-row and OFX double-count bugs. Safe undo that spares manual entries and asks first. One screen, one commit path, one amount parser.
*Exit:* every golden statement reconciles to the rupee, or fails with a clear message.

**Phase 2: the categorisation loop (large).** Fix the payee reader against the corpus. Corrections become memory and fix like rows with a preview. Ship a merchant dictionary for the most common Indian payees. Import uses the catalogue. Stop editing a note from locking the category. Warn on shadowed rules. Category delete cascades. Server rejects a category whose kind contradicts the sign. Show where each category came from.
*Exit:* measured on the corpus, the share of rupees auto-categorised correctly after a first import and ten corrections. Set the target after the first measurement, not before.

**Phase 3: insights you can trust (medium).** Data-quality gate. Period completeness. A minimum history before any "usual". Salary detection instead of "any credit". Fix Left to Spend in budget mode. Minimum amount and dismiss on duplicate charges. Separate subscriptions from other recurring payments. Fix the assistant's date handling. Collapse the 14 insight types to about 6.
*Exit:* no insight shows when the data is stale or incomplete, and a late-salary household sees no false alarm.

**Phase 4: money-core correctness (medium).** Goals earmarking. FX missing-rate handling and historical rates. Make balance adjustments visible. Lock account currency once transactions exist. Plan projection from the held mix, with tax and a range. Capital-gains classes after a CA review.
*Exit:* the CA worked-example test grows to cover each fixed area.

**Phase 5: simplify and trust (medium).** The merges and cuts above. Password recovery. Automatic backup. Correct the "nothing is sent" wording. Tie licences to a person. Separate the signing key into updates versus licences, with a password on it.
*Exit:* the navigation holds roughly half the entries it does now.

## What we do not know, and cannot from the code

- **Whether people want it.** Nothing here has been tested with real people. The guided setup is listed as "Testing with real people" still to do. The fastest honest measurement: sit your father down with his real statements and watch the first import without helping.
- **Acceptance rates.** We have no numbers, and I will not invent any.
- **Tax figures.** Every item tagged "[verify with CA]" needs a qualified accountant before it is shown as advice.

## Decisions needed from you

1. The 0.2.0 release: clean the seven early database-setup files first, publish as they are, or hold.
2. Whether to start with Phase 0 now. It needs real statements from the banks your family uses.
3. Which merges and cuts you agree with, since they remove things you have built.

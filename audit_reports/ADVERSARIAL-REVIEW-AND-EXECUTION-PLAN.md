# Adversarial review of the Financer dossier, merged improvements table, and phased execution plan

| | |
|---|---|
| Date | 2026-10-15 |
| Subject | `FINANCER-AUDIT-DOSSIER.md` (v1.0), repo commit `769a5a6` |
| Companion | Dossier corrections are applied in place; see §A.3 |

## A. Capabilities, independence, and what was verified

**What I could do (and did):** read files, grep, count, and inspect the repo; earlier in this session I ran the API suite (247 passing) and the e2e suite (29 passing). For this review I re-inspected the code behind the five claims I trusted least.

**What I could not do:** browse (so no legal, regulatory, or fee claim was checked against a primary source; **none verified**), interview users, observe sessions, or see any payment or usage data. None exists for this product.

**Independence: this review is NOT independent.** The same model wrote the dossier and is reviewing it in the same context. Treat it as a second pass by the author, which catches arithmetic and wording errors, not blind spots. A truly independent reviewer should get the dossier plus the repo with none of this conversation. I have not read any other review.

### A.1 Claims re-checked for this review

| Claim in dossier | Re-check | Result |
|---|---|---|
| "340 test cases" | Compare with run counts | **Wrong.** 340 came from a text search that misses parameterised and multi-line tests. Runs this session: API 247; core 168 (earlier run); e2e 29. |
| "Spend by `todayIn()` in the household's zone" | Read `packages/core/src/dates.ts:134` | **Wrong.** Defaults to hard-coded `Asia/Kolkata`; `households` has no timezone column. Correct for India, wrong for anyone elsewhere. |
| Audit log append-only trigger "NOT-EXAMINED" | Read `001_core.sql:142-148` | **Verified (R2).** Trigger raises on UPDATE or DELETE. Side effect: it collides with erasure (new finding N1). |
| Export formula neutralisation "R2 partial" | Read `export.ts:13-15` | **Verified (R2).** Cells that start like formulas are neutralised; plain numbers pass. |
| "Stale FX shown with no age" | Read `fx.ts:58-85`, `reports.ts:98`, `Holdings.tsx:144` | **Narrower than stated.** `pickRate` returns the rate date and lookback is a **parameter**; the dashboard passes 30 and discards the date. Holdings shows its rate date. So the defect is "dashboard drops a date it already has". |
| "No version column on transactions" | Read PATCH `UPDATE` in `transactions.ts:266` | **Confirmed (R2).** Unconditional update by id + household. |
| "No user or household deletion" | Read `members.ts` routes | **Confirmed (R2).** Members can be invited, edited (PATCH), and given a reset link; none can be removed. |
| "Net worth excludes properties" | Grep `properties` use | **Worse than stated.** `properties.value_minor` feeds **no total anywhere** (not net worth, not Plan, not home). No link to an account. |
| "Test count by file: 36 route files" | `ls` | 37 files. Trivial. |

### A.2 Not re-checked (still as in the dossier)
Encryption-at-rest implementation, nginx/CSP, passkey/SSO internals, business-books accounting correctness, load, mobile on a real device.

### A.3 Dossier edits made because of this review
Corrected: test count; timezone statement; audit trigger status; export neutralisation status; FX finding wording; net-worth finding (properties counted nowhere); F1 extended with audit-log and transcript retention. Edits are marked "(corrected in review)".

---

## B. Review steps 1 to 5

### Step 1: Integrity check

| # | Issue | Type |
|---|---|---|
| I1 | Test count (340) contradicted by the dossier's own R1 numbers (247 + 168 + 29) | Contradiction |
| I2 | "Household zone" implemented as a constant | Intent described as behaviour |
| I3 | Evidence table labels test runs as "E6"; test results are R-rungs, not evidence levels. They prove the code does what its tests say, not that the product is useful | Misapplied hierarchy |
| I4 | "Ten lenses" read as ten opinions; they are one author's decomposition | Overclaim by structure |
| I5 | Usefulness grades such as "USEFUL NOW" for Budgets rest on the existence of tests, not use | Unsupported |
| I6 | Scenario table shows "R1 (existing)" for ~12 items without re-reading each test; a weak assertion would invalidate it | Unsupported |
| I7 | M19 "export totals equal screen: R1 partial" was not examined | Unsupported (downgrade to R4) |
| I8 | F5 and F2 severities were set before checking user-visible behaviour | Overconfident |
| I9 | The plan said "Plan roadmap … not personalised advice" is "OBSERVED in e2e"; that is a UI string, not a legal position | Intent vs fact |
| I10 | The brief's market anchors (₹99/month, conversion, churn) were carried in without a source; they are labelled HYPOTHESIS but still shape §7.4 | Anchoring |
| I11 | "Strongest evidence of value" was technical quality, which does not bear on the paid job | Category error (noted in the dossier, worth repeating) |

### Step 2: Attack the paid job

**Does the offer survive?** No, because it does not exist. Five of six slots are UNKNOWN (dossier §2.3). The honest status is "a personal tool with a large feature set", not "a product with an offer".

**Strongest free alternative:** the user's bank and UPI apps plus a spreadsheet. Bank apps already give automatic, zero-effort categorisation of the person's own transactions. A user would **not** switch for passive tracking. A user *might* switch for: (a) joint/family money with private accounts, (b) one view across many banks and cards that the person already collects statements for, (c) a reconciled month-end number they trust. Each is a HYPOTHESIS with no evidence.

**Cost-to-serve inputs:** none measured, none quoted. Every term is UNKNOWN or UNVERIFIED (dossier §2.8). The model is a formula, not an economics case. Cannot say price covers cost, support, or acquisition. Acquisition cost is absent entirely from the formula; the brief's "cost to serve" excludes it, and §7.5 only sets kill criteria.

**Involuntary churn:** cannot exist yet (no billing). When it does, treat failed mandates separately (done in plan).

**Attack on the "narrow" decision:** "narrow, test one job" is only valid if the owner is willing to hide ~80% of what was built. Nothing in the repo shows that willingness (the stated direction is "maximum configurability").

### Step 3: Attack the ledger

**Fixtures run (R1, existing tests, this session):** balances reconcile through inserts/edits/moves/bulk/transfers/deletes; re-import is idempotent; transfers detected and excluded; private-account visibility; viewers cannot write; assistant proposals do not execute until confirmed.

**Fixtures only designed (NOT RUN):** card repayment (definition verified at R2, fixture not executed), stale FX, spend/net-worth agreement, concurrent edit, delete household, restore.

**Cases the dossier's fixtures miss**

| Case | Why it breaks | Likely result today |
|---|---|---|
| Joint account imported by both spouses into two separate account records | `external_key` uniqueness is per account, so the same statement lands twice | Household totals double-count (INFERRED, R3) |
| UPI reversal: debit then credit within minutes, different narration | transfer matcher looks at own-account pairs, not merchant reversals | Appears as income and spend, inflating both |
| Partial refund or cashback weeks later | no refund policy documented | Counted as income |
| Reimbursement from a friend (split dinner) | an incoming UPI is "income" | Savings rate inflated |
| Pending vs posted | no state on transactions | Bank "pending" lines either imported twice or missed |
| Cheque or bill paid on a holiday (value date vs posting date) | one date field | Month assignment off at edges |
| Timezone | hard-coded `Asia/Kolkata` | Wrong "today" for travellers/abroad |
| Financial year (Apr–Mar) | calendar-month views only | Tax-time reports not aligned |
| Loan EMI counts as spending by design | migration 010 | Users may read "Spent" as lifestyle spend |
| Property value | recorded, counted nowhere | "Net worth" omits the largest asset for many families |
| Gold/holdings | in Plan, not in dashboard net worth | Two totals |
| Currency | rate lookback 30 days, date dropped | Silent staleness on dashboard |
| Concurrent edits | unconditional UPDATE | Lost correction |
| Rounding | bigint everywhere; some UI/insight paths convert via `Number()` for display | Display only; low |

### Step 4: Trust, security, regulatory

- **Tenancy:** application-level scoping, no database row-level security, no automated cross-tenant sweep. Exposure matters only when someone else's data is held; today the port is loopback only (OBSERVED in README).
- **Consent / deletion:** none implemented. Deleting a household would need: all household tables (cascade exists), the blob store, `embeddings`, `agent_messages` and `action_runs` (assistant transcripts contain amounts and payees), and **`audit_events`**, which has no foreign key to households, keeps `user_id`, `ip`, and free-form `detail`, and is protected by a trigger that blocks DELETE (N1).
- **Breach handling:** no SOP, no detection (no alerting beyond logs). Needs a professional for the clock and the content of notices.
- **AI data flow:** records flow to whatever `LLM_BASE_URL` is. Injection defence is a prompt sentence plus the human confirm. The confirm step is the real control; the card shows the structured input, which is the right design. No evaluation set exists.
- **Needs a professional (not me):** DPDP duties and notice text; SEBI view on Plan allocation and next steps; Account Aggregator route; trademark of "Financer" (listed in the repo's own SKIPPED); clean-room confirmation for the Sure-derived taxonomy; GST correctness of business books (a CA).

### Step 5: Usability and simplification

Where a tired first-time user on a low-end phone quits (INFERRED from the page structure, not observed):
1. **Account setup before any result.** Household, account, opening balance and date are all required before value.
2. **Import column mapping.** A bank CSV with an unfamiliar layout is a stop sign.
3. **First dashboard.** Many widgets; "no income recorded yet" until categories/budget exist; the number they came for ("left to spend") depends on a budget being set.
4. **Vocabulary.** "Pots/chests", "sinking funds", "holdings", "pending", "policies", "board".
5. **Navigation.** About 22 entries, five groups, collapsible.
6. **Weight.** Charts and an assistant on a weak connection; bundle size not measured (NOT-EXAMINED).

---

## C. Review output (Step 6)

### C.1 Five most consequential risks

| Rank | Risk | Dossier IDs | Reasoning | Confidence | Counterevidence | Verification |
|---|---|---|---|---|---|---|
| 1 | **There is no paid job, so every investment in breadth is unfalsified.** | §2.3, §1 | Five of six offer slots unknown; no E1 to E4 data; ~27 pages | High | The owner is a real user of a Sure fork and may have a real job in mind | Owner writes the sentence; 5 observed sessions |
| 2 | **Cannot lawfully/ethically hold others' data: no erasure, consent, or breach path.** | F1, N1, N5 | No deletion; audit and transcript retention; no notice | High on the gap; the legal duty itself UNVERIFIED | Single-household, loopback-only today | Lawyer's list; build deletion job; row-count test |
| 3 | **Headline numbers are not provably consistent** (spend variants, net worth ×2, properties counted nowhere, dashboard drops FX date). | F2, F3, F5, EV-6, EV-7 | Users decide from these numbers; disagreement destroys trust faster than a missing feature | Medium-High | Central view is sound; most insights use it | Agreement test across home/reports/budgets/plan/assistant |
| 4 | **Data loss and silent overwrite are unproven:** no restore drill; last-write-wins edits. | F6, F11 | A backup never restored is a hope; one lost correction is a visible bug | Medium | Sealed backup has unit tests; dumps are taken before deploys | Restore into scratch DB and compare balances; two-tab edit test |
| 5 | **Regulatory drift in Plan** (allocations, next steps, protection checks shown as guidance). | F15 | Whether it is "personalised advice" is for a lawyer; a disclaimer string is not an answer | Low-Medium (UNVERIFIED) | Generic by span; names classes not products | Lawyer review of page + export |

### C.2 Strongest evidence in the product's favour
- Money is bigint; balances are database-maintained and a test proves they stay exact through the mutation types listed (R1).
- Private-account visibility is enforced in SQL and tested for members and viewers (R1).
- Writes by the assistant are proposals that need a human yes; tested (R1).
- Honest self-disclosure: the repo's `SKIPPED.md` and `SECURITY.md` list gaps instead of hiding them. A founder who writes "Not yet: external security audit" is easier to trust.
- None of this is evidence of demand. It is evidence of care.

### C.3 Strongest argument against the current strategy
The strategy is **breadth plus configurability**: every request adds a screen (board, themes, plan horizons to 75 years, pots, chests, policies, sinking funds, business books). Each addition raises the surface that must be correct, tested, explained and secured, while the single thing a paying person needs (a number they trust, from their own data, quickly) has not been measured with anyone. If the first ten households cannot get an accepted number in one sitting, additional pages are irrelevant; if they can, most pages will still not be why they pay. The risk is an excellent, correct, unused product.

### C.4 Simplest version that delivers the central promise
Central promise (HYPOTHESIS): *"Upload a bank statement; see what is left to spend this month, and why."*

Keep: sign-in, one household, accounts, statement import with verification, categories (30 defaults, not 280), budget per category, "left to spend", transactions list with "why this number" listing, export, backup.
Everything else is reachable but off by default or absent. About 8 screens.

### C.5 What to remove or delay
- **Remove or hide by default:** Board; theme count beyond light/dark/system plus 2; Plan horizons beyond 1/5/10/25 years; semantic search; business books (until chosen as the job).
- **Delay:** pots/chests renaming, properties/holdings/policies until merged with accounts (R-1 to R-4), assistant LLM mode until the evaluation set passes, SaaS billing, OCR, STT/TTS, scheduled reports.
- **Do not build:** referral/commission flows; any data-monetisation; named-product investment suggestions.

### C.6 Verdicts

| Verdict | Grade | Deciding level |
|---|---|---|
| TRUST | **Conditional.** Strong storage and access control for one household. Not defensible for strangers until F1/N1, F2/F3, F11 are closed. | R2/R1 code inspection; no external audit |
| USEFUL | **UNKNOWN.** Plausibly useful for the author; unproven for anyone else | E5/E6 only |
| BUSINESS | **NOT ASSESSABLE.** No price, billing, instrumentation or buyer | None; absent |

### C.7 Next three tests most likely to change the decision

1. **Five observed first sessions** with real statements: record time to the first number the person accepts and where they stop. (Moves USEFUL; may kill breadth.)
2. **A hand-collected payment:** ask the five to pay ₹99 by UPI after session two. (E1; moves BUSINESS from NOT ASSESSABLE.)
3. **Agreement and restore tests:** one test that proves home, reports, budgets, plan and assistant return the same spend and net worth for one fixture month, and one restore drill. (Moves TRUST; takes days, not weeks.)

### C.8 Three claims I am least sure of
1. That joint-account double import happens. It follows from per-account `external_key` uniqueness, but I did not run it; a de-dup step across accounts may exist in the transfer matcher.
2. That the dashboard "Spent" is misread by users because loan EMIs count as spending. This depends on how the UI labels it, which I did not review line by line.
3. That ~80% of the surface is "not the paid job". That is a judgement from feature count and my own inference about what people pay for; feature count is exactly what the review rules say not to infer from.

---

## D. Merged improvements table

Sources: **D** = dossier finding (F#), **R** = this review (N#), **S** = `docs/SKIPPED.md` item, **X** = dossier redundancy map (R-#).
Priority: **P0** blocks hosting others or invalidates a headline number; **P1** needed before charging; **P2** simplification; **P3** later. Effort: S ≤ 2 days, M ≈ 1 to 3 weeks, L > 3 weeks.

### D.1 Trust, correctness, and data safety

| ID | Improvement | Source | Prio | Effort | Acceptance | Phase |
|---|---|---|---|---|---|---|
| T1 | Household/user deletion job with receipt; purge blobs, embeddings, transcripts, runs, sessions | F1, N5 | P0 | M | Row-count test = 0 for household in every table | 2 |
| T2 | Resolve audit-log vs erasure: pseudonymise `user_id`/`ip`/`detail` for deleted subjects through a controlled function; document retention | N1 | P0 | S-M | Trigger remains; erasure function is the only path; test | 2 |
| T3 | Consent record (notice version, timestamp) at sign-up and when an LLM/embedding endpoint is enabled; withdrawal | F1, F9 | P0 | S | Table + UI + test | 2 |
| T4 | Single "spend" definition; route duplicate-charge and recurring queries through it; label "includes loan payments" | F2, X R-11 | P0 | S-M | Agreement test passes | 1 |
| T5 | One `net_worth()` including holdings, properties (with value history) and FX; show breakdown | F3, N2 | P0 | M | Same figure on dashboard, plan, assistant | 1 |
| T6 | Return and display FX rate date; flag when older than 1 day | F5 | P1 | S | Dashboard shows "rate from …" | 1 |
| T7 | Optimistic concurrency (`updated_at` precondition) on transactions, budgets, goals | F6 | P1 | M | Second writer gets 409 and a choice | 3 |
| T8 | Restore drill, scripted, recorded; document RPO/RTO | F11 | P0 | S | Balances equal live; log kept | 1 |
| T9 | Cross-tenant GET/PATCH sweep over every route with another household's ids | tenancy review | P1 | S-M | Test fails closed | 2 |
| T10 | `acct_visible` on the new-payee subquery | F14 | P2 | S | Test | 1 |
| T11 | Joint-account double-import guard (cross-account duplicate hint at import) | N-ledger | P1 | M | Fixture: same file into two accounts is flagged | 3 |
| T12 | UPI reversal and reimbursement handling (link, or mark "not income") | ledger review | P1 | M | Fixture rows | 3 |
| T13 | Pending vs posted state | ledger review | P2 | M | Statement fixture | 3 |
| T14 | Documented refund/cashback policy | ledger review | P1 | S (decision) + S | Written rule + fixture | 1 |
| T15 | Household timezone setting (default IST) | I2 | P2 | S | Migration + test | 3 |
| T16 | Financial-year (Apr–Mar) period option | ledger review | P2 | S-M | Reports toggle | 4 |
| T17 | Remove or reconnect `budgetStatus`/`monthlyFlow`; delete other unused core exports | F4, X | P2 | S | No unused money function | 1 |
| T18 | Upgrade/override `uuid` via `exceljs` | F12 | P2 | S | `pnpm audit` clean | 1 |
| T19 | Breach-response SOP, incident log, notification template (lawyer reviews) | §6, SOPs | P1 | S + legal | SOP file exists, drilled | 2 |
| T20 | "Why this number" and "Report a wrong number" on aggregates | §4.5 | P1 | M | Lists contributing rows; stores a replayable note | 3 |
| T21 | LLM evaluation set (30 cases) run on a real model; require source names in replies | F9 | P1 | M | 100% injection/cross-user pass | 5 |
| T22 | Soften "You never have to trust the wording" copy | §4.1 | P2 | S | Copy change | 1 |

### D.2 Product focus, instrumentation, and business

| ID | Improvement | Source | Prio | Effort | Acceptance | Phase |
|---|---|---|---|---|---|---|
| B1 | Write the paid-job sentence and set the four thresholds, dated | §2.3, §2.11 | P0 | S | In `DECISIONS.md` | 0 |
| B2 | Ten privacy-safe product events (no payees or amounts) | F7 | P1 | S | Events visible in one SQL query | 0 |
| B3 | Five observed sessions, scripted | §7.3 | P0 | S | Notes + times recorded | 0 |
| B4 | Hand-collected payment test (P1) | §7.4 | P0 | S | Count of payers | 0 |
| B5 | First-run path cut to: account → import → one number; hide the rest by default | Step 5 | P1 | M | Time to first number measured | 4 |
| B6 | Default to ~30 categories, reveal depth on demand | Step 5, §7.10 | P1 | M | New household sees ≤ 30 | 4 |
| B7 | Merge property/holding/policy models into the account spine | F10, X R-1/2 | P2 | L | One "what I own" list | 4 |
| B8 | Merge sinking funds into pots; pending into recurring | X R-3/4 | P2 | M | One "saving for" and one "to pay" list | 4 |
| B9 | One insight service for home, `/insights`, alerts | X R-5 | P2 | M | Thresholds in one place | 4 |
| B10 | Decide the business-books fate (job, spin out, or hide) | X R-7 | P2 | S (decision) | Recorded decision | 4 |
| B11 | Remove or hide Board, extra themes, semantic search by default | C.5 | P2 | S | Behind a setting | 4 |
| B12 | Move Sure migration out of the product image | X R-12 | P3 | S | `tools/` or separate package | 4 |
| B13 | Regenerate README and merge status docs | F13 | P3 | S | One status doc | 4 |

### D.3 Items skipped earlier (from `SKIPPED.md`), re-ranked by the review

| ID | Item | Prio | Why | Phase |
|---|---|---|---|---|
| S1 | Email/push delivery of reminders and sign-in links | P1 if hosting others; P3 otherwise | Needed for reset and consent mail | 6 |
| S2 | SaaS billing provider-agnostic | P3 until B4 shows payers | Do not build before hand payments | 7 |
| S3 | Connector framework (AMFI prices, bank connections) | P3 | Needs AA/legal answers; unlocks cost line | 7 |
| S4 | Learned categorising from corrections | P2 | Likely the main "it got easier" signal; build only after B3 shows categorising as the pain | 5 |
| S5 | Duplicate pending transaction merge | P2 | Overlaps T13 | 3 |
| S6 | OCR bill autofill, scanned statement import | P3 | Not tied to evidenced pain | 8 |
| S7 | STT/TTS | P3 | Same | 8 |
| S8 | Scheduled reports | P3 | Same; becomes P2 if CAs are the buyer | 8 |
| S9 | Assistant cost meter, streaming | P3 | Only matters with a hosted LLM | 5 |
| S10 | LLM-worded insights; small-model routing | P3 | Needs T21 first | 5 |
| S11 | Reset financial data | P1 | Same family as deletion (T1) | 2 |
| S12 | Desktop and mobile shells | P3 | Mobile only after B5 | 8 |
| S13 | Per-person budgets | P3 | Needs evidence of joint-family use | 5 |
| S14 | Policy premium linked to a bill; property linked to a loan and valuation history | P2 | Folded into B7 | 4 |
| S15 | Passkeys need a hostname; SSO tested against real provider | P1 if hosting | Real-world sign-in | 6 |
| S16 | Real-phone run for mobile | P1 | Dossier lens 7 | 4 |
| S17 | Review passes not run (hallmark, etc.) | P3 | Style passes; lower value than T-series | 8 |
| S18 | Tax-saving guidance, live returns, personalised advice | **Do not build** until lawyer opinion | Regulatory | n/a |
| S19 | Trademark check "Financer"; clean-room confirmation | P1 before any public name use | Lawyer | 2 |
| S20 | Pots linked to real transfers | P3 | Feature depth | 8 |

---

## E. Phase-wise execution plan

Principles: no new features until the numbers agree and the data is recoverable; every phase ends with a decision the founder can make; each phase has a stop condition. Durations assume one person part-time and are planning estimates, not forecasts.

### Phase 0: Decide and observe (weeks 0 to 2)
**Goal:** replace UNKNOWN with evidence about the job.
- B1 write the paid-job sentence and thresholds (dated).
- B2 add ten product events (S effort).
- B3 run five scripted sessions with real statements.
- B4 collect hand payments (UPI) after session two.
- **Exit:** a dated decision in `DECISIONS.md`: continue / narrow / change job / stop.
- **Stop if:** fewer than 3 of 5 reach an accepted number, then fix import/first run before anything else.

### Phase 1: Make the numbers defensible (weeks 1 to 4, overlaps Phase 0)
**Goal:** one definition of spend and net worth; recoverable data.
- T4 one spend definition; T5 one net worth; T6 FX date; T14 refund policy (written); T17 dead core functions; T18 dependency; T10; T22; T8 restore drill.
- **Exit:** agreement test (home = reports = budgets = plan = assistant) passes; restore drill logged.
- **Stop if:** a definition change moves historic numbers materially: write release notes and show before/after to the owner before deploy.

### Phase 2: Be able to hold someone else's data (weeks 4 to 8; only if Phase 0 says "yes, others")
**Goal:** erasure, consent, tenancy proof, breach readiness.
- T1 deletion job; T2 audit/erasure resolution; T3 consent record; S11 reset financial data; T9 cross-tenant sweep; T19 breach SOP; S19 trademark and clean-room (lawyer); lawyer reads §6 questions (DPDP, SEBI, AA).
- **Exit:** deletion proven by row-count test; lawyer's written answers on the six questions in dossier §6.
- **Stop if:** a legal requirement cannot be met inside the runway: do not host others; remain a household tool.

### Phase 3: Fix the ledger's blind spots (weeks 6 to 10)
**Goal:** the cases real statements contain.
- T7 concurrency; T11 joint double-import; T12 UPI reversal/reimbursement; T13 pending vs posted (with S5); T15 timezone; T20 "why this number"/"report a wrong number".
- **Exit:** every fixture in dossier §7.2 marked R1 (run), not "designed".
- **Stop if:** T11/T12 need heuristics that produce false matches: show as suggestions only, never auto-merge.

### Phase 4: Simplify (weeks 8 to 14)
**Goal:** one job, visibly simpler.
- B5 first-run path; B6 30 default categories; B7/B8 model merges (S14 folded in); B9 one insight service; B10 business-books decision; B11 hide Board/themes/semantic; B12, B13; S16 real-phone run; T16 financial year.
- **Exit:** a new household sees ≤ 10 navigation items; time to first number measured against Phase 0 baseline.
- **Stop if:** time to first number does not improve versus baseline: revert the hiding and re-test.

### Phase 5: Assistant and learning, only on evidence (weeks 12 to 16)
- T21 evaluation set on a real model; S4 learned categorising if Phase 0 showed categorising as the pain; S9/S10 if a hosted model is used; S13 only if joint-family use is observed.
- **Exit:** evaluation passes (100% injection and cross-user); learned categoriser improves acceptance rate on a held-out set.
- **Stop if:** any injection executes a write: disable LLM mode.

### Phase 6: Hosted readiness (weeks 14 to 18; only if hosting)
- S1 email delivery; S15 passkeys on a hostname and SSO against a real provider; observability and alerts; incident drill; row-level security considered after the T9 sweep.
- **Exit:** incident drill logged; restore time measured.

### Phase 7: Money (only after B4 shows payers)
- S2 billing with the cheapest rail that supports mandates, failure and retry tracking; paywall rules from dossier §2.10; S3 connectors only after the AA/partner legal answer.
- **Exit:** first recurring payment collected; involuntary churn tracked separately.

### Phase 8: Optional depth
- S6 OCR, S7 STT/TTS, S8 scheduled reports (higher if a CA channel works), S12 shells, S17 style review passes, S20 pot transfers.
- Each needs its own evidence: a named user asked for it twice.

### Cadence
Weekly 30-minute ritual from dossier §10: five metrics, two session notes, one decision, one journal line. Re-audit after Phase 1 and after Phase 4, as a delta report only.

### Dependencies

```
Phase 0 ──► decides ──► Phase 2 (hosting) ──► Phase 6 ──► Phase 7
   │
   └─► Phase 1 ──► Phase 3 ──► Phase 4 ──► Phase 5
```

Phases 1 and 0 run in parallel; Phase 2 only starts on a "host others" decision; Phase 4 must not start before Phase 1's agreement test exists, or the simplification will move numbers without a safety net.

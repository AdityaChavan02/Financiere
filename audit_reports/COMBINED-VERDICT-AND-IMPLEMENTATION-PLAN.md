# Financer: combined audit verdict and implementation plan

| | |
|---|---|
| Date | 2026-10-16 |
| Inputs | Claude dossier + Claude self-review, and five outside reviews of the dossier: **Grok**, **Kimi**, **Qwen**, an unnamed long review (`FINANCER-INDEPENDENT-ADVERSARIAL-REVIEW.md`, called **Review-M** below), and **GLM** (`.docx`) |
| Directive from the owner | Do not delete features. Anything that is not connected, or whose data does not flow to where it must for the product to add value, must be fixed. |
| Status | Phase 0 and Phase 1 are being executed in this session; the log is at the end |

## 1. What the reviewers had, and what that means

| Reviewer | Had the repo? | Ran anything? | Verified law? | Weight I give it |
|---|---|---|---|---|
| Claude (me) | Yes | Yes (tests, audit, restore drill, DB query) | No | Best on code facts; **not independent** |
| Grok | No | No | No | Good synthesis, adds nothing new |
| Qwen | No | No | No | Short; one overreach ("deceptive", "fraud") |
| Kimi | No | No | Partly (DPDP, secondary sources) | Good ledger and abandonment points; legal timing contested below |
| Review-M | No | No | Yes: DPDP commencement, SEBI definition (primary PDFs) | Most careful on law and on "reported vs reproduced" |
| GLM | No | No | No (chose not to browse) | Best new ledger cases (J1 to J7), best integrity catches |

None of the outside reviewers could open the code. Their findings are about the dossier's claims. **Where I could check a claim against the repo, I did.** Everything below is labelled by what I did myself (REPRO = reproduced in this session, CODE = read in code, REPORTED = from a reviewer only).

## 2. Where the reviewers agree (taken as settled)

| # | Consensus | My check |
|---|---|---|
| C1 | No paid job is evidenced; USEFUL unknown; BUSINESS not assessable | **Confirmed, and worse**: the owner's live database shows **one day of use** (15 Oct 2026), 1 session, 1 account, 21 transactions, **zero** budgets, goals, bills, properties, holdings or policies (REPRO, SQL counts only, no values read) |
| C2 | Spend and net worth are defined in more than one place | CODE confirmed (F2/F3) |
| C3 | No deletion, consent, or breach path blocks hosting others | CODE confirmed (F1) |
| C4 | Restore was never drilled | **Now done (REPRO): restore of `pre-assistant-20261015-211439.dump` into a scratch database matched the live database on transactions (21), accounts (1), households (1), and total balances (52,666,007 minor units), and on migrations (18). The audit table differs (8 vs 13) only because the live app kept running after the dump.** |
| C5 | Concurrent edits are last-write-wins | CODE confirmed |
| C6 | AI data flow has no disclosure and no evaluation set | CODE confirmed |
| C7 | Breadth and vocabulary load hurt first run | Agreed; addressed by *progressive disclosure*, not removal (see §4) |

## 3. Where they disagree, and how I settle it

| # | Disagreement | Settling evidence | My decision |
|---|---|---|---|
| D1 | **Is EMI-as-spend a bug?** Kimi: accounting error. Review-M: valid choice if labelled. GLM: the real harm is the **savings rate** (investments counted as spend make a household that invests 30% look like it saves ~0). | CODE: `in_analytics` includes `loan_payment` and `investment_contribution`; `home.ts` computes "kept" as `received − spent`. So GLM is right and it is a **live bug in the savings figure**, even if the budget behaviour is a choice. | Keep EMI and investments in *budget/left-to-spend* (they are real outflows); **show them as separate lines**; compute **savings/"kept" treating investment contributions as saved**. Done in Phase 1. |
| D2 | **Does DPDP already bind?** Kimi: duties and a 72-hour clock apply now. Review-M (cites the Gazette): most provisions commence 13 May 2027; one earlier. | Not verifiable by me (no browsing). Reviewers conflict; Review-M cites primary documents, Kimi cites secondary. | **Treat the timing as lawyer-confirmed, but design now.** Deletion, consent record and breach SOP are built *before any second household*, regardless of the date. |
| D3 | **Remove Board, business books, themes, semantic search?** (Grok, Kimi, Qwen, GLM yes; Review-M "hide, don't blindly merge") | Owner's directive: no deletion. | **Keep all.** Move them behind "Advanced/Optional" in the navigation and first-run path (config already exists: simple mode, dashboard layout). Nothing removed. |
| D4 | **Merge overlapping models (property/holdings/pots/funds)?** (Grok, Kimi, Qwen: merge; Review-M: research first) | CODE: the overlap is real, but the *harm* is disconnected data, not the presence of two forms. | **Do not merge tables.** Connect them: one wealth calculation that every screen reads, explicit links (property ↔ account), and one place each totals come from. Merge only if sessions show people confused. |
| D5 | **Is trust "fatal for multi-tenant" or "conditional"?** | It is a **gate**, not a defect: the product is single-household and loopback-only today. | **Conditional.** Gate: no second household until Phase 2 passes. |
| D6 | **Plan roadmap: delay or keep?** (Kimi, Qwen, Review-M: hold back until lawyer) | Owner wants it; wording is education; SEBI classification is a lawyer's call. | **Keep for the owner's household; do not expose to others until a lawyer classifies it.** Also fix its data (property class is always 0, see §5). |
| D7 | **"Safe by design" copy** (Qwen: deceptive) | Already softened in plan; confirm card shows structured fields. | Soften wording; no change to behaviour. |
| D8 | **Cross-tenant sweep scope** (GLM: must include mutations) | Agreed, obviously right. | Include GET, PATCH, DELETE, POST. |

## 4. My verdict

| Verdict | Grade | Deciding evidence | What would move it |
|---|---|---|---|
| **TRUST** | **Conditional.** Strong at the storage layer (restore now proven for the owner's data; balances and privacy tested). Weak at the aggregate layer (spend, net worth, savings, plan inputs disagree) and **fails for strangers' data** until Phase 2. | CODE + REPRO | Agreement test passing; deletion proven; cross-tenant sweep |
| **USEFUL** | **UNKNOWN, with an uncomfortable fact:** the only user has used the app for one day and entered almost nothing. "Useful" cannot be inferred from a product that has not been lived in. | E2-adjacent (REPRO, owner DB) | Four weeks of the owner entering real data, plus 5 observed sessions |
| **BUSINESS** | **NOT ASSESSABLE.** | None | A hand-collected payment |

**Strategy verdict.** Three things are simultaneously true and the plan must respect all three:
1. The breadth is intentional and the owner wants it kept (D3). Fine.
2. Breadth has a hidden cost the reviewers underplayed: **modules that are not wired to each other** produce numbers that are silently incomplete (a flat that counts in no total; a Plan that thinks the household owns zero real estate; a policy premium that never closes a bill). A person trusting these will be misled. This is the owner's own stated bar ("data isn't properly flowing"), and it is the first thing to fix.
3. The product has never been *lived in*. The quickest evidence is the owner using it on real data. Fix the wiring so doing that is safe, then do it.

**What I take from the reviews, and what I do not**

| Taken | Why |
|---|---|
| One wealth number, one spend definition, one savings definition | Three reviewers plus code |
| Show rate dates; flag stale | Cheap, user-facing trust |
| Cross-tenant sweep including writes | GLM, right |
| Own-usage query | GLM, done |
| Restore drill | All, done |
| Proposal-correctness eval (confirm cards show model-written descriptions) | GLM, a real gap |
| Optimistic concurrency | All |
| Content-level duplicate guard for cross-format imports (GLM J5) | Real gap; `external_key` differs between exports |
| UPI reversals, refund policy, pending lines (GLM/Kimi) | Real statements contain them |
| Financial-year reports; GST on subscription (GLM) | India-specific, cheap to do or note |
| Connect disconnected modules (owner) | The owner's bar |

| Not taken | Why |
|---|---|
| Remove Board/themes/business books/search | Owner directive; harm comes from disconnection, not existence |
| Merge tables now | Risky migration for no evidenced gain (D4) |
| Delete "dead" core functions wholesale | Some are building blocks; instead wire or cover them (Phase 3) |
| "Fatal"/"fraud" framing | Overstates a single-household tool |
| Build billing, bank linking, OCR, STT/TTS now | No evidence of demand; each needs money or legal answers first |
| Stop feature work entirely | Not needed; the order is fix wiring, then live in it, then extend |

## 5. Connectivity audit (the owner's criterion)

CODE-verified by reading routes and grepping consumers. "Yes" means the module's data reaches that surface.

| Module | Net worth (dashboard / assistant) | Plan | Home | Alerts | Search | Assistant tools | Backup | Verdict |
|---|---|---|---|---|---|---|---|---|
| Accounts / balances | Yes | Partly (only bank, cash, investment, loan, card) | Yes | Some | Yes | Yes | Yes | OK, Plan misses `crypto`, `other_liability` |
| **Properties** (value) | **No** (fixed in Phase 1) | **Deliberately outside the invested pool; now reported beside the plan, and no longer suggested again** | **No** | No | **No** (fixed in Phase 1) | Yes (`property.list`) | Yes | **Disconnected**: a recorded flat counted nowhere |
| **Holdings** (gold, bonds…) | **No** (fixed in Phase 1) | Yes | No | Yes (maturity) | **No** (fixed in Phase 1) | Yes (`holding.list`) | Yes | Plan and dashboard disagreed |
| **Policies** | n/a | Yes (cover checks) | No | Yes | **No** (fixed in Phase 1) | Yes (`policy.list`) | Yes | **Premium not linked to a bill** |
| **Sinking funds** | n/a | Yes | Yes | **No** | **No** (fixed in Phase 1) | Yes (`sinking_fund.list`) | Yes | Not part of goals or pots; own island |
| **Pending items** | **No** | No | Yes | Yes | **No** (fixed in Phase 1) | Yes (`pending.list`) | Yes | Not in left-to-spend |
| Goal pots | n/a | Yes | Partly | Partly | Partly | Yes | Yes | OK |
| Boards | n/a | n/a | n/a | n/a | Cards link out | Yes | Yes | OK |
| Insights ×3 (home, `/insights`, alerts) | n/a | n/a | Yes | Yes | n/a | Yes | n/a | Same facts, different thresholds |

Concrete defects found while building this table (CODE):
- **W1.** `plan.ts` never counted real estate, yet the model target for spans of 10 years or more asks for 5–10% property. On closer reading the exclusion from the invested pool is *correct* (a home you live in does not pay the bills) and was already flagged in the response as `propertyAccountsExcluded`, but the UI never showed it and the model kept telling property owners to buy more. Fixed: owned real estate is reported beside the plan and the target share goes to debt.
- **W2.** `properties.value_minor` feeds no total anywhere. No link to an account, so linking cannot be used to avoid double counting.
- **W3.** Dashboard net worth counts accounts only; Plan adds holdings; neither adds properties.
- **W4.** `home.ts` "kept" = received − spent, and spent includes investment contributions, so investing reduces "kept" (D1).
- **W5.** Duplicate-charge insight uses `NOT is_transfer` only (ignores `excluded`, `one_time`, split parents).
- **W6.** New-payee insight subquery lacks `acct_visible`.
- **W7.** Dashboard discards the FX rate date that `pickRate` returns.
- **W8.** Search does not cover properties, holdings, policies, sinking funds, pending items or pots.
- **W9.** Alerts do not include sinking funds that are behind their pace.
- **W10.** Policy premium is not linked to a recurring bill (already in SKIPPED.md).

## 6. Implementation plan

Priority logic: (1) make every number honest and connected, (2) prove recoverability and correctness of the pipeline, (3) make the product safe to hold others' data, (4) make first use easy without removing anything, (5) learn from real use, (6) extend. "Gate" means a later phase must not start until it passes.

### Phase 0: Evidence and recovery (done now)
| ID | Item | Status |
|---|---|---|
| 0.1 | Restore drill with balance comparison | **Done (REPRO)** |
| 0.2 | Owner usage query | **Done (REPRO)**: 1 day, 1 session, no budgets/goals/bills/properties |
| 0.3 | Combined review and plan | This document |

### Phase 1: One truth for every number (executing now)
| ID | Item | Fixes | Acceptance |
|---|---|---|---|
| 1.1 | `wealth-service`: one function that totals accounts (with FX and rate date), holdings at latest rates, and properties (value, not double-counted when linked to an account); returns a breakdown | W1, W2, W3, W7 | Dashboard, Plan and assistant read the same figure for one fixture |
| 1.2 | Migration 019: `properties.account_id` (optional link; linked property is not added twice) + web select on the property form | W2 | A linked property is counted once |
| 1.3 | Dashboard net worth returns `breakdown` and `rateAsOf`; web shows the breakdown and the rate date when older than a day | W3, W7 | Visible in UI; e2e |
| 1.4 | Plan reads the wealth service; `property` class filled | W1 | Plan allocation shows real estate |
| 1.5 | Savings/"kept" treats investment contributions as saved; "Spent" shows loans & investments as a separate line | W4 (D1) | Fixture: invest 30% → kept ≈ 30% |
| 1.6 | Duplicate-charge insight uses the central definition | W5 | Excluded transaction not flagged |
| 1.7 | `acct_visible` on new-payee subquery | W6 | Privacy test |
| 1.8 | Search covers properties, holdings, policies, sinking funds, pending, pots | W8 | Search test |
| 1.9 | Agreement test: home, reports, plan, assistant agree on spend, kept and net worth for a fixture month | C2 | Test in suite |
| 1.10 | Soften "Safe by design" copy | D7 | Copy |

### Phase 2: Connect the islands (next)
| ID | Item | Fixes |
|---|---|---|
| 2.1 | Policy premium ↔ recurring bill (create/link on policy form; paying closes the bill) | W10 |
| 2.2 | Sinking funds show in goals and alerts when behind pace; contribution can come from a transfer | W9 |
| 2.3 | Pending items included in "left to spend" as expected in/out, with a switch | gap |
| 2.4 | Property ↔ loan account link; property value history (reuse valuations) | SKIPPED |
| 2.5 | One insight service (home, `/insights`, alerts read the same rules) | R-5 |
| 2.6 | Plan includes `crypto`, `other_asset`, `other_liability` classes; protection checks use all visible accounts | W1 |
| 2.7 | ~~Assistant tools for property, holding, policy, pending, fund reads~~ **Already existed** (`property.list`, `holding.list`, `policy.list`, `pending.list`, `sinking_fund.list`); the first version of the matrix was wrong on this and is corrected | n/a |
| 2.8 | Content-level duplicate guard on import (date + amount + normalised payee within account) as a *review list*, not auto-delete | GLM J5 |

### Phase 3: Ledger correctness for real statements
| ID | Item |
|---|---|
| 3.1 | Optimistic concurrency (`updated_at` precondition, 409 on conflict) for transactions, budgets, goals |
| 3.2 | UPI reversal/refund policy: document, then suggestion-only matching ("looks like a reversal of …") |
| 3.3 | Pending vs posted state on transactions and in import |
| 3.4 | Refund/cashback month attribution rule (GLM J1, J3) |
| 3.5 | Household timezone setting; remove hard-coded Asia/Kolkata default dependence |
| 3.6 | Financial-year (Apr–Mar) option in reports and plan; subscription GST note for pricing |
| 3.7 | Fixtures for: split with excluded child, partial bill payment, one_time visibility, card partial repayment |
| 3.8 | Wire or cover unused core functions (`budgetStatus`, `monthlyFlow`): call from SQL aggregates or add production-path tests |
| 3.9 | Cross-tenant sweep over **all** methods |

### Phase 4: Safe to host someone else (gate: owner decides to host)
| ID | Item |
|---|---|
| 4.1 | Household/user deletion job with receipt; purge files, embeddings, transcripts, runs, sessions; backup retention stated |
| 4.2 | Audit-log vs erasure: pseudonymise subject fields through a controlled function; trigger stays |
| 4.3 | Consent record (notice version, time) incl. when an LLM/embedding endpoint is enabled; withdrawal |
| 4.4 | Reset financial data (already in SKIPPED) |
| 4.5 | Breach SOP and incident log; lawyer review |
| 4.6 | Backup crypto review (KDF, passphrase policy, rotation) |
| 4.7 | Lawyer: DPDP applicability and timing, SEBI view of Plan, AA route, trademark "Financer", clean-room |
| 4.8 | Assistant: per-household opt-in for LLM, disclosure of fields sent, **proposal-correctness evaluation**, injection set run on a real model |

### Phase 5: Use it, then simplify what real use shows
| ID | Item |
|---|---|
| 5.1 | **Owner enters real data for 4 weeks** (the missing evidence) |
| 5.2 | Ten privacy-safe product events; weekly review |
| 5.3 | Five observed sessions with strangers' statements; hand-collected payment ask |
| 5.4 | First-run path: import → one number; everything else behind an "Advanced" group (no removal) |
| 5.5 | Default ~30 categories, depth on demand |
| 5.6 | Real-phone run; bundle size and first-load time |

### Phase 6: Extend only on evidence
SKIPPED items re-ranked: learned categorising (only if sessions show categorising is the pain), scheduled reports (higher if CAs are a channel), email delivery (needed for hosting), connectors and billing (only after a payment and legal answers), OCR and speech (last).

## 7. Execution log



### 2026-10-16: Phase 0 and Phase 1 done, deployed

Commit `6fc606b` (+ `ab0211b`), migration 019 applied to the live stack, backup `pre-phase1-wiring-*.dump` taken first. API 256 tests, core 168, e2e 29 pass.

| ID | Result |
|---|---|
| 1.1 | `wealth-service.ts`: dashboard, plan and assistant read one figure |
| 1.2 | Migration 019 + `properties.account_id`; account picker on the property form; refuses an account the person cannot see |
| 1.3 | Net worth returns `breakdown` and `rateAsOf`; Net worth card says "rates from <date>" when the rate is older than today, and how many accounts are not counted for lack of a rate |
| 1.4 | Plan reads the wealth service (converted foreign balances, crypto as equity, other liabilities); real estate shown beside the mix; no property suggestion for owners |
| 1.5 | "Kept" counts investments as saved; "Spent this month" says how much of it is loan payments and investments; the dashboard no longer re-derives it |
| 1.6 / 1.7 | Duplicate-charge uses `in_analytics` and ignores split parents; new-payee check respects account privacy |
| 1.8 | Search covers properties, holdings, policies, sinking funds, pending money, pots |
| 1.9 | `test/wealth.test.ts`: 9 tests (net worth parts, link, privacy, rate age, plan note, kept, agreement of home and dashboard, duplicate rule, search) |
| 1.10 | Copy softening: **not done** (the assistant panel sentence still reads "You never have to trust the wording"). Open. |
| 0.1 | Restore drill passed (see §2) |

**What is not done and why**
- 1.10 copy: trivial, left for the next pass.
- e2e for the new property link field and plan note: API tests cover the behaviour; the UI path is not browser-tested.
- Phase 2 onward: not started. Next in order: 2.1 policy premium ↔ bill (needs the bill form to accept a prefill), 2.2 sinking-fund alerts, 2.3 pending in left-to-spend, 2.5 one insight service, 2.8 duplicate review list.
- A correction to this document: the first matrix said some assistant tools were missing; they existed.

### 2026-10-16: Financiere, sign-up, settings, demo household, Phases 2–4 (partly)

Done and tested (API 292, core 175, e2e 29):

| Item | Result |
|---|---|
| Name | "Financiere" from configuration, shown everywhere a person sees it |
| Login for many | sign-up modes `first`/`open`/`closed`; one email one login; terms and privacy accepted and recorded; households isolated (every id route swept) |
| Household settings | migration 020; 40 rules of thumb editable in Settings; defaults in one place |
| Shared services | one wealth, budget and insight calculation for every screen (1.1, 2.5) |
| Bills | EMI, SIP and card transfers match their bills (2.x); a suggested payment is "confirm", not "overdue" |
| Ledger | concurrency (3.1), household time zone (3.5), financial-year report (3.6), kept vs spent (1.5) |
| Privacy | consent record, language model off until agreed with what is sent shown, erase household with receipt, restore into a shared install (4.1–4.3, 4.8 partly) |
| Demo | `apps/api/src/demo` seeds a 27-year-old's family for a year; an independent-oracle test recomputes every headline figure |
| Audit | `DATA-FLOW-AND-HARDCODING-AUDIT.md` |

Still open: policy premium ↔ bill (2.1), sinking-fund alerts (2.2), property ↔ loan (2.4), UPI reversal / pending-posted / refund attribution (3.2–3.4), cross-format duplicate guard (2.8), breach SOP and counsel (4.5, 4.7), real model evaluation (4.8, 5), observed sessions (5.x).

### 2026-10-16 (evening): templates, panels beside the page, connections, statement realities, document reading

Done and tested (core, API and web suites green at the time of writing; see the end of this entry for counts and anything not run):

| Item | Result |
|---|---|
| **Plan templates** | Seven researched strategy templates (life-stage, Fortress balance sheet, Patient compounder, Index and forget, All seasons, Four quarters, Indian household core) with the mind-set, what each asks, who it suits, sourced approximate figures and guardrails checked against real records; your own from a questionnaire (`plan_templates`, migration 022). The Plan page opens on **Strategy**: the choices in a right-hand panel, the chosen one in the main area. `PLAN-TEMPLATES-RESEARCH.md` |
| **Panels** | Every right-hand panel (about 35 forms and drawers) now opens under the top bar and the page narrows beside it with a small gap, instead of covering it; on a phone it is a full sheet. One shell slot (`side-slot.tsx`) and one `Dialog` change, so no screen was edited one by one |
| **Dashboard** | Cards re-flow by the width they actually have (container queries), fill gaps (dense flow), share a row height; the four headline figures sit in one row; month-on-month arrows compare like with like (same day of last month); donut and trend components for reuse |
| **2.1 policy ↔ bill** | A policy's premium is a bill (migration 023 `recurring_series.policy_id`): made from the policy, follows its changes, closed when paid (the policy's next due date moves on), removed with the policy; never made twice; one alert per payment |
| **2.2 sinking funds** | "Behind pace" and "past its date" alerts with what is needed a month, using the same rule as pots |
| **2.4 property ↔ loan** | A property names its loan account; equity (value less what is owed); a value history (`property_values`) with growth in a year and a year-on-year rate; "Record a new value" |
| **3.2 refunds and reversals** | A credit that looks like the refund of an earlier purchase is **suggested** (same amount, same payee, the words of a return; two independent signals needed; ties refused), confirmed or rejected by a person; a confirmed refund counts against the purchase's month and category (`refundAttribution` setting) |
| **3.3 pending vs posted** | A payment can be pending; the statement row that posts it updates it instead of adding a second one |
| **2.8 duplicate imports** | Rows a second import may have brought in under another key (a PDF after a CSV) are flagged for keep/remove, "sure" ones removable in one click |
| **Document reading** | Scan page: photo, PDF or pasted text, read on the device (PaddleOCR PP-OCRv6 in a worker, three levels), classified, extracted by kind, checked to add up, suggested an account and category, shown beside the photo, entered after confirmation; a receipt for a payment already recorded is attached, not counted twice. `OCR-AND-DOCUMENT-READING.md` |

**Not done, with reasons**
- **Photo reading has not been run end to end**: it needs the model files (`pnpm --filter @financer/web ocr:models`, about 176 MB for all three levels), which are fetched per install and were not downloaded without the owner's say-so. Pasted text, PDFs with text and every extractor are tested.
- Real-world accuracy of the readers is unmeasured (the sample set is written by the same authors; see §4 of the OCR record).
- 3.4 cashback with no purchase to match is left as income; attribution applies only to confirmed links.
- Posted-balance reconciliation for pending items (the account balance includes pending payments).
- Business invoices become a payment or a bill, not a business-books entry.
- Hindi (Devanagari) documents need the Devanagari recognition model; not wired in.
- Counsel's reading of SEBI classification of the Plan page, DPDP applicability and the trademark: still not obtained.

### 2026-10-16 (night): speed audit, and the way to keeping data on the person's own devices

Full record: `PERFORMANCE-AND-LOCAL-FIRST.md`. Core 258, API 324, web unit 38 and browser 42 tests pass; deployed (database backed up first to `financer-backups/financer-pre-speed-*.dump`).

| Item | Result |
|---|---|
| **Whole-history screens** | On a 63,626-transaction household: home 1,579 → 45 ms, insights 1,455 → 31, categories 679 → 32, search 195 → 15. Causes: the privacy function called once per row (95 call sites, now one set lookup, migration 024), a date range hidden behind a shared query, unindexed search (migration 025). `scale.test.ts` guards it. |
| **Opening the app** | Sign-in check, screen code and data now start together; last session's data is shown first and always refreshed; every other screen's code is fetched when idle (not on a metered link); 65 → 30 script files. Browser gain is only 1.0–1.6x: a warm start is about 560 ms of browser work. |
| **Data only on the person's devices** | Tested: the existing API and all 25 migrations run unchanged on PGlite (Postgres in WebAssembly); a 63k-transaction household reopens in 0.6–0.9 s and home answers in 129 ms with no network. Designed, not built: encrypted change log through a relay that holds no readable data, per-account keys for private accounts, Tauri 2 desktop shell, engine inside the web view for phones. |

**Not done, with reasons**
- The 10x target is met on the screens that were slow, not on the browser's own start-up; only a resident app removes that.
- Tauri 2 and its effect on the document reader's threads (cross-origin isolation in WebView2) is untested.
- Sync, the relay, per-account keys and phone packaging are design only (build order in section 7.5 of the speed record).
- Real phone and real network timings are not measured.


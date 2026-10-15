# Financer roadmap: what is asked, what exists, how deep, what is next

Compiled 2026-10-15 from every request in the project conversation, `docs/PARITY.md`, audit notes 001-010,
and the reference screenshots (the "Family Ledger" product).

**Depth scale** (judged on the whole stack: data, API, screen, tests)

| Level | Meaning |
|---|---|
| Not started | Nothing exists |
| Surface | Something you can see or call, but thin: one path, little automation, few tests, or built but not wired in |
| Medium | Works end to end for the normal case, has tests, some gaps in the edges or the polish |
| Deep | Edge cases handled, enforced in the database where it matters, tested, reviewed, and easy to use |

## 1. Scorecard

| Depth | Count | Share |
|---|---|---|
| Deep | 12 | 20% |
| Medium | 10 | 16% |
| Surface | 10 | 16% |
| Not started | 29 | 48% |
| **Total** | **61** | |

("Deep" is deliberately strict: only things with database-level enforcement and a test for each rule.)

## 2. Every feature, its depth, and what Deep needs

### A. Money core (steps 1-5, deployed)

| # | Feature | Depth | To reach Deep |
|---|---|---|---|
| 1 | Transactions: add, edit, search, filter, splits, tags, attachments, one-time and excluded flags | Deep | done |
| 2 | Transfers: auto-match, review, reject | Deep | done |
| 3 | Rules engine v2 with run history | Deep | AI actions (Phase 6) |
| 4 | Budgets with rollover, income plan, moves | Deep | per-person budgets (BudgetShare) |
| 5 | Recurring: bills, subscriptions, income, instalments, price changes | Deep | calendar view and income-plan tabs (Phase 2) |
| 6 | Goals with pledges | Deep | done |
| 7 | Investments: ledger, FIFO gains, XIRR, splits | Deep | live prices (connectors, Phase 7) |
| 8 | Import: CSV, QIF, OFX, Mint, YNAB, Actual, PDF text, staged review, undo | Deep | scanned PDF needs OCR (Phase 8) |
| 9 | Export and sealed backup / restore | Deep | done |
| 10 | Access: TOTP, recovery codes, passkeys, SSO, API keys, invitations, roles | Deep | SMTP delivery of links, real-IdP smoke test |
| 11 | Private and shared accounts, enforced in SQL | Deep | per-person budgets |
| 12 | Action Registry, agent-proposes / human-confirms, job queue | Deep | assistant UI (Phase 5) |
| 13 | Typed accounts, valuations, exchange rates, multi-currency | Medium | daily balance history chart, account statements |
| 14 | Categories (hierarchy, colours) | Medium | icons, merge, bulk re-categorise |
| 15 | Merchants and tags | Medium | provider merchants, auto-detect, duplicate merge |
| 16 | Documents (per person, per account, expiry) | Medium | OCR text, search, linked-to-anything |
| 17 | Family (people, relationships, sealed identity numbers) | Medium | tree view, per-person net worth |
| 18 | Business books (parties, invoices, payments, journal) | Medium | tax reports, reminders, recurring invoices |
| 19 | Reports: net worth, income, cash flow | Medium | cashflow sankey, outflow donut, print report |
| 20 | Dashboard | Surface | rebuild around "where do I stand" (Phase 2) |
| 21 | Settings | Medium | Simple mode, appearance, grouped sections |
| 22 | Reset financial data | Not started | Phase 9 |
| 23 | Auto-categorise (learned from your own corrections) | Not started | Phase 6 |

### B. Shell and design (latest request)

| # | Feature | Depth | To reach Deep |
|---|---|---|---|
| 24 | Theme engine: 13 palettes plus default, contrast guarantee | Surface | wired to a picker (Phase 1), whole-product audit |
| 25 | Full-width main area with small padding | Not started | Phase 1 |
| 26 | Collapsible sidebar (remembers its state) | Not started | Phase 1 |
| 27 | Global search in the top bar | Surface | Phase 1 (names), semantic search with pgvector (Phase 5) |
| 28 | Notifications and reminders centre | Surface | Phase 1 (feed + reminders), email / push delivery (Phase 9) |
| 29 | Grouped navigation and breadcrumb | Not started | Phase 1 |
| 30 | Simple mode (hide advanced screens) | Not started | Phase 2 |
| 31 | LLM-readable design (landmarks, labelled regions, stable test ids) | Surface | audit every screen (Phase 2 onwards) |
| 32 | Onboarding / first-run guide | Surface | Phase 2 |
| 33 | Mobile layout | Surface | pass over every page (Phase 2) |
| 34 | Accessibility: axe checks in e2e | Medium | per new screen |

### C. Features seen in the reference screenshots

| # | Feature | Depth | To reach Deep |
|---|---|---|---|
| 35 | Money overview: received, spent, left to spend, saved | Not started | Phase 2 |
| 36 | Coming up: bills in the next 7 / 30 / 60 days | Not started | Phase 2 (the data exists) |
| 37 | Pending receivable and payable | Not started | Phase 3 |
| 38 | Sinking funds | Not started | Phase 3 |
| 39 | Insights feed (rule-based first) | Not started | Phase 2, assistant-written in Phase 5 |
| 40 | Plan page (budget + goals together) | Not started | Phase 2 |
| 41 | Properties: documents, who pays what | Not started | Phase 3 |
| 42 | Holdings: gold, silver, jewellery, bonds, FD, with per-unit rate; held / sold / pledged / gifted | Not started | Phase 3 |
| 43 | Policies: cover, premium, next due, ends, status | Not started | Phase 3 |
| 44 | Alerts tab (what needs attention in the family) | Not started | Phase 3 (shares the notifications feed) |
| 45 | Print / PDF report | Not started | Phase 2 |

### D. Requested platform features

| # | Feature | Depth | To reach Deep |
|---|---|---|---|
| 46 | Board (Miro-like, React Flow, linked to the app) | Not started | Phase 4 |
| 47 | Assistant chat UI with citations, confirm cards, follow-up chips | Not started | Phase 5 |
| 48 | Assistant backend: tools over your data, proposals | Medium | streaming, memory, cost meter |
| 49 | pgvector embeddings and semantic search | Surface | Phase 5 (table exists, nothing fills it) |
| 50 | Connector framework (AMFI prices, banks) | Not started | Phase 7 |
| 51 | OCR bill autofill | Not started | Phase 8 |
| 52 | Speech to text and text to speech | Not started | Phase 8 |
| 53 | Scheduled automatic reports | Not started | Phase 8 |
| 54 | "Systems one model" / fast executing models | Not started | Phase 6 |
| 55 | SaaS billing (provider-agnostic, switched off) | Not started | Phase 9 |
| 56 | Desktop and mobile shells | Not started | Phase 9 |
| 57 | Sure parity: statements per account | Not started | Phase 3 |
| 58 | Sure parity: pending duplicate merge | Not started | Phase 6 |
| 59 | PDF statement import for scans | Surface | Phase 8 |
| 60 | Market-data providers | Not started | Phase 7 |
| 61 | Review passes (code review, simplification, UX, hallmark) | Surface | one per phase |

## 3. Phases (each ends with tests, e2e, a backup and a deploy)

| Phase | Name | Contents | Items |
|---|---|---|---|
| **1** | **Shell and wayfinding** | Full-width main, collapsible sidebar, grouped nav, search, notifications and reminders, theme picker | 24-29 |
| 2 | Home that answers "where do I stand" | Money overview, left to spend, coming up, insights, Plan page, Simple mode, print report, onboarding | 20, 30-33, 35, 36, 39, 40, 45 |
| 3 | Family Ledger extras | Properties, Holdings, Policies, Alerts, sinking funds, pending, statements | 37, 38, 41-44, 57 |
| 4 | Board | Boards, sticky notes, shapes, edges, live app cards, saved in Postgres | 46 |
| 5 | Assistant and insights | Chat UI, citations, confirm cards, embeddings, semantic search | 47-49 |
| 6 | Smart categorising | Learned categorising, duplicate merge, fast model routing | 3, 23, 54, 58 |
| 7 | Connectors | Framework, AMFI prices, bank connections | 50, 60 |
| 8 | Documents that read themselves | OCR, bill autofill, speech, automatic reports | 51-53, 59 |
| 9 | Run it for others | SaaS billing, email delivery, reset data, desktop and mobile shells | 22, 28, 55, 56 |

Every phase also does: audit note in `docs/sure-audit/` or `docs/`, parity regenerated, a design check against the
reference screenshots, the review skills as passes, and a pre-deploy `pg_dump`.

## 4. Status

| Phase | State |
|---|---|
| 1 Shell and wayfinding | **Done 2026-10-15.** Full-width main area (3-5 px gutters at small sizes, 20 px on desktop), sidebar that collapses to an icon rail (Ctrl B, remembered), grouped menu and "you are here", search bar in the top bar (pages, transactions by name or amount, accounts, bills, goals, people, documents, payees, categories; Ctrl K), alerts and reminders bell (bills due and overdue, trials, expiring documents and passports, goal dates, waiting assistant proposals; snooze, dismiss, read; reminders once, weekly, monthly, yearly), 13 colour themes with a picker in Settings. Checked: 12 new API tests, theme DOM test, and every theme scanned for contrast in light and dark in the browser. |

What Phase 1 deliberately leaves for later: semantic search by meaning (Phase 5), email or push delivery of alerts (Phase 9),
a trigram index on search (add when a household has more than about 100k transactions).

Found and fixed on the way: the theme engine used an invalid DOM property name, so choosing a theme threw in the
browser; and brand-coloured text could fail contrast on the soft wash in some themes. Both now have tests.

| Phase | State |
|---|---|
| 2 Home that answers "where do I stand" | **Done 2026-10-15.** New `/api/home`. Dashboard now leads with **Left to spend this month** (budget, or income when there is no budget, less spent and bills still to pay), then net worth, received, spent, saved; **Coming up** over 7 / 30 / 60 days with what to pay and what to expect; **Insights**, each with a "Based on" line (savings kept, spending against the same days last month, biggest category rise, budgets over, overdue bills, subscriptions cost, uncategorised, goal dates); a **Getting started** checklist that disappears when done. **Plan** page puts budgets and goals under one menu entry (old links redirect). **Simple mode** (Settings) hides investments, business books, rules and tags. **Print or save as PDF** on Dashboard and Reports with menus hidden. 8 new API tests, 2 new browser tests. |

Phase 2 leaves: a sankey cashflow and outflow donut (charts), Bills calendar and income-plan tabs, and a per-screen mobile pass
beyond the overflow check (all go in as Phase 3 and Phase 5 touch those screens).

| Phase | State |
|---|---|
| 2 leftovers | **Done 2026-10-15.** Outflow donut with weighted list and a one-month cashflow Sankey (both with a "Show as table" alternative); Bills calendar and Income plan tabs; every main page (19) checked for horizontal overflow on a phone, which found and fixed an overflowing tab bar. |
| 3 Family Ledger extras | **Done 2026-10-15.** Migration 015. Properties (who pays what, yearly cost and rent, documents), Holdings (gold, silver, bonds and deposits valued by one daily rate per name, held / sold / pledged / gifted), Policies (cover, premium, next due, status), Sinking funds (monthly amount needed, locked withdrawals), Pending money (to receive / to pay, part payments), Alerts page, per-account Statements, home blocks for Pending and Sinking funds, alerts for premiums, owed money and maturities, all registered as assistant actions and included in the sealed backup. 15 new API tests. |

Review passes run on Phase 2 leftovers and Phase 3: `/code-review` at high effort (10 findings; 9 fixed with tests, 1 skipped
with a reason), code simplification, engineering code review (authorisation scoping and injection checked), UX review (long
forms now fold secondary fields under "More details"), design-taste (scoped to marketing pages; only the copy and contrast
rules apply to a product UI). Not run as separate passes: the other code-review skills restate the same checks, and hallmark.

| Phase | State |
|---|---|
| 4 Board | **Done 2026-10-15.** Migration 016. Boards with sticky notes (5 colours), text, flowchart shapes (step, decision, start or end), lines with labels, and cards from your own data (accounts, bills, goals, people, documents, payees) that open the real record. Notes can become reminders. Saved automatically; a second editor is refused instead of overwritten. Every board also reads as a plain list. Links are restricted to in-app paths. MIT library: React Flow (`@xyflow/react`). |
| Dashboard configuration | **Done 2026-10-15.** The three-dot menu has Customise dashboard: show or hide each of 8 charts and numbers, set each one's width (small, medium, wide), reorder, and go back to the default. Saved per person on the server, so it follows you. Four optional metrics added: savings rate, due in 7 days, overdue, needs a category. |
| Plan: Add a budget | **Done.** A primary "Add a budget" button picks a category and amount. |
| Menu | Sections fold (remembered), tighter spacing, Alerts moved up, Tidy up folded on first visit, fade shows when more is below. |

The full list of what is still open and why is in `docs/SKIPPED.md`.

| Phase | State |
|---|---|
| 5a Transactions and categories | **Done 2026-10-15.** Amounts without minus signs or arrows (colour plus a hidden "Money out / Money in"); brighter green and red that still pass contrast; payee shown as the name ("Zomato Ltd", not the UPI string; the original stays visible beneath); a 280-entry category tree to eight levels with icons chosen automatically from the name and editable (icon and colour) later; searchable picker that shows the path; "Add suggested categories" for existing households; category and tag suggestions with the reason. Migration 017. |
| 5b Plan v2 | **Done 2026-10-15.** Plan opens on a Roadmap: spans from 1 month to 75 years or custom; projection in nominal and today's money; financial independence number and the saving that reaches it; protection checks for the family (emergency fund, life cover, health cover, nominees, will, loan load); a model mix by span with the gap to what you hold; next steps in order; goals needing effort; every assumption visible and editable. Goals divide into pots (name changeable: pot, bucket, chest, envelope, jar or your own) with dates, monthly need and "where more effort is required". Budgets show pace against the month, grouped by parent category, with suggestions. Migration 018. |
| 5c Assistant and insights | **Done 2026-10-15.** Assistant page (Ctrl-free: nav entry and `/assistant?ask=`): prompt starters, thread with earlier conversations, "Looked at" source chips, follow-up chips, failure message with the reason, proposal cards (plain-language fields, "Needs your yes", Confirm / Not now, result shown). Works with no language model: built-in answers (overview, bills, net worth, budgets, goals, plan, spending on something, add a transaction as a proposal) and says plainly which is in use. Insights page: category rises, biggest expense, new payees, charged-twice, subscription price changes, saving-rate change, idle cash, uncategorised; each shows what it rests on and "Ask about this". Search by meaning (pgvector, 768-wide, OpenAI-compatible embedding endpoint): off until `EMBEDDING_MODEL` is set; hourly background index; private accounts respected; shows under "Similar by meaning" in the search bar. |

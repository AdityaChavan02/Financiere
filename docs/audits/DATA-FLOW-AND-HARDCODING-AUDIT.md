# Data flow and hardcoded values: what was found, what was fixed, what remains

| | |
|---|---|
| Date | 2026-10-16 |
| Method | Read the code paths for storing, fetching, transferring, linking and displaying money; then **used the app as a person would**: a demo household (a 27-year-old, spouse and two small children) with a year of records was created through the public API, and every figure on every screen was recomputed independently from the raw rows (`apps/api/test/demo.test.ts`). Where the two disagreed, or an insight was unhelpful, the cause was found and fixed. |
| Evidence | Every finding below was **reproduced** (R1) unless marked "read only". Tests added for each fix. |

## 1. Defects found by using the app (all fixed)

| # | What a person would have seen | Cause | Fix | Test |
|---|---|---|---|---|
| U1 | **"Left to spend" hugely negative** (-₹62,856 on a healthy month) | Total of the budget lines was set against **all** spending, including EMI, SIPs and categories with no budget | Left to spend is what is left of the budgets (the figure the budgets screen adds up); spending outside budgets and bills outside budgets are reported beside it, not subtracted from a budget they were never part of | `demo.test.ts` "agrees across the dashboard and the budgets" |
| U2 | **Assistant failed on its own starter question** ("I could not find that in your records") | A tool result longer than 6,000 characters was cut mid-JSON, so it could not be read | Results are shrunk item by item and stay valid JSON; limit is configuration (`AGENT_TOOL_OUTPUT_CHARS`) | `assistant.test.ts` "long tool results" |
| U3 | **EMI, SIP and PPF bills "overdue" for ever** | Matching only looked at non-transfer transactions; these are paid by moving money to another account | Matching also reads the outgoing leg of loan, investment and card transfers, identified by memo and destination account | `demo.test.ts` "matched every EMI, SIP…" |
| U4 | **A bill shown as overdue/urgent when its payment had been found** | A suggested (not yet confirmed) match was ignored by alerts and insights | Alert says "confirm payment"; insight "N payments look like bills you owe"; not counted as overdue | notifications + demo tests |
| U5 | **Savings looked terrible for a household that invests** | Money put into SIPs/PPF counted as spent in "kept", the plan's living costs and the emergency-fund target | Investing is counted as kept; plan expense and emergency target exclude it | `demo.test.ts` "plans from what living costs" |
| U6 | **Plan showed a PPF and EPF as equity** | Every investment account was treated as shares | Allocation class comes from the account subtype (PPF, EPF, FD, NSC, SSY: debt; gold bond: gold; demat, mutual fund, NPS: equity) | demo test (debt > equity) |
| U7 | **Plan told a flat-owning family to buy property** | Real estate never counted; model target for 10+ years is 5–10% property | Owned real estate is reported beside the plan and the model stops suggesting it | `wealth.test.ts` |
| U8 | **"UPI-GADGET-HUB-1" shown as "Gadget"; "UPI-SWIGGY-swiggy@ybl" as "UPI SWIGGY swiggy"** | Payee cleaner kept only the first hyphen part, and treated a whole narration containing "@" as a handle | Hyphen-split names are joined until a handle, reference or generic tail; narrations with rail prefixes are split | `payee.test.ts` |
| U9 | **"School fees is 199% above your usual"** (a quarterly fee) | Average divided by 3 whatever the history | Averages divide by the months that exist; a category needs ≥2 earlier months with spending to have a "usual" | demo test |
| U10 | **"Your biggest expense: Transfer"** | The EMI transfer leg named "Transfer" was eligible | Transfers are not "an expense" in that insight | demo test |
| U11 | **Early-month "you are saving 90%"** | Month-to-date income against full-month history | Like-for-like (same days of earlier months), and quiet until day 7 (setting) | insights tests |
| U12 | **A flat recorded on the Properties page counted nowhere** | `properties.value_minor` fed no total | One wealth calculation for dashboard, plan and assistant; a property can be linked to its account so it is never counted twice | `wealth.test.ts` |
| U13 | **Dates frozen at server start** (a default "today" evaluated once) | `IsoDateString.default(todayIn())` inside route setup | Computed per request in the household's time zone | read + typecheck; routes changed |
| U14 | **Server time zone leaked into "today"** (backup stamps, loan schedule, daily jobs, assistant) | `new Date()` / `current_date` in several places | All use the household time zone; daily jobs per household | tests + tenancy test (time zone changes `asOf`) |
| U15 | **Dashboard spent/saved computed twice** | Web re-derived "saved" from cash flow | Web uses the server's definition | `demo.test.ts` |

## 2. Hardcoded values

### Moved into household settings (editable in Settings → Household rules, with defaults in `packages/core/src/settings.ts`)

time zone · number/date locale · financial-year start month · exchange-rate look-back and staleness · plan history months · budget history months · goal pace days · transfer match days and FX tolerance · duplicate-charge window · every insight threshold (rise %, minimum share, big-payment share, new-payee share, saving-rate delta, idle-cash months, history months, minimum day of month, minimum months of history) · alert look-ahead/look-back/"soon" days · fixed and variable bill tolerances · invoice tax rates, default rate and due days · whether pending money is held back from "left to spend" · whether the assistant may use a language model.

### Moved to configuration or one constant

product name (`PRODUCT_NAME`, served to the screens; exports, authenticator label and passkey name follow) · notice version · assistant tool-result size · household currency fallback (`DEFAULT_CURRENCY`, one definition) · number/date locale (`setFormatLocale`; no `currency === "INR"` checks left) · sign-up mode (`first`/`open`/`closed`).

### Left in code on purpose

| Value | Why it stays |
|---|---|
| Algorithm parameters (recurring detection score thresholds, 400-day detection window, 20,000-row scan limits, hash and KDF parameters) | Tuning of the method, not a rule a household would choose; documented in code |
| Password length 12, session cookie flags, rate limits | Security policy (rate limits and session length are environment configuration already) |
| Category catalogue, theme palettes, asset-class names | Content, versioned with the product |
| Coming-up windows 7/30/60 days on the home screen | A display choice (three tabs); not a financial rule |
| Plan assumptions (returns, inflation, withdrawal rate) | Already per-person, visible and editable; defaults are labelled as assumptions |
| Sample CSVs in `staging.ts` with "INR" and bank names | Templates for people to download |

## 3. Data connection map (after the fixes)

| Module | Net worth | Plan | Home | Alerts | Search | Assistant | Insights | Backup | Erasure |
|---|---|---|---|---|---|---|---|---|---|
| Accounts | yes | yes (liquid, by subtype) | yes | yes | yes | yes | yes | yes | yes |
| Properties | **yes** (unless linked to an account) | beside the mix | no | no | **yes** | yes | no | yes | yes |
| Holdings | **yes** | yes | no | yes | **yes** | yes | no | yes | yes |
| Policies | n/a | yes (cover) | no | yes | **yes** | yes | no | yes | yes |
| Sinking funds | n/a | yes | yes | no | **yes** | yes | no | yes | yes |
| Pending money | optional hold-back | no | yes | yes | **yes** | yes | no | yes | yes |
| Pots and goals | n/a | yes | partly | partly | **yes** | yes | yes (date) | yes | yes |
| Bills | n/a | yes (debt service) | yes | yes | yes | yes | yes | yes | yes |

Connected since (see the plan log, 2026-10-16 evening): a policy's premium is a bill; sinking funds raise "behind pace" alerts; a property names its loan and keeps a value history; refunds are matched to the purchase they undo; pending payments are posted by the statement; rows a second import may have repeated are listed for a decision. Still **not** connected: pots do not move real money.

## 4. Safety, tenancy and login

| Area | State | Evidence |
|---|---|---|
| Sign-up modes | `first` (private), `open` (anyone, own household), `closed` | `tenancy-settings.test.ts` |
| One email, one login | second sign-up on an email is refused | same |
| Terms and privacy accepted and recorded with a version | required when sign-up is open | `privacy.test.ts` |
| Households cannot reach each other | every id-taking route, every method, with another household's real ids: refused, nothing changed | `tenancy-settings.test.ts` (10 ids by default, `FULL_SWEEP=1` for all) |
| Language model off until the household agrees, and what is sent is shown | | `privacy.test.ts`, Settings → Privacy |
| Erase a household (owner, password, typed name) | every row, file, session, audit trace removed; receipt without names; another household untouched; audit log still append-only | `privacy.test.ts` |
| Take a household back in to an install with others | refused on any clash | `privacy.test.ts` |
| Two people editing one transaction | second is told (409), the first correction is kept | `concurrency.test.ts` |

## 5. Not done, and why

- Email delivery of sign-in links and reminders (needs SMTP; invitations are still handed over by the owner).
- A real language model and embedding model have never been run against this build; the evaluation set (injection, cross-household, proposal correctness) is designed, not run.
- (Done since: pending vs posted, refund matching and month attribution, cross-format duplicate review. Open: the account balance still includes pending payments; cashback with no purchase to match stays income.)
- Backups taken before an erasure still contain the data until they are deleted; the receipt and the screen say so. A stated retention period needs the owner's decision.
- Counsel's reading of DPDP applicability, SEBI classification of the Plan page, trademark of the name: not obtained.
- Restore drill: done once on the owner's data (matched); not yet repeated after migrations 019–021.

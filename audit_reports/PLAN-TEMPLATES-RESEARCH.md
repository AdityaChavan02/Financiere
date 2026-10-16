# Plan templates: where each comes from, what it asks, and what the figures are

| | |
|---|---|
| Date | 2026-10-16 |
| Scope | Seven ready-made ways of looking after money, each with the mind-set behind it, what it asks of the person, who it suits, a mix, guardrails checked against the person's real figures, and the long-run figures found for its real-world version. A person can also make their own from a short questionnaire. |
| Status | Education and illustration, not advice. Every template carries the plan page's disclaimer. SEBI classification of the Plan page is still open for counsel (see the plan log). |

## 1. The seven, with sources

| Template | Idea and source | Mix it aims for (of the invested pool) | Figures found (secondary sources; vary with dates) |
|---|---|---|---|
| **Life-stage plan** | Standard glide-path planning: the further away the goal, the more growth. Built into the app. | follows the span and risk profile | the projection uses the return assumptions the person can see and change |
| **Fortress balance sheet** | The phrase appears among the basic principles in Jamie Dimon's JPMorgan Chase shareholder letters (a bank holding far more capital and cash than it needs). **Applying it to a household is our reading, not Dimon's advice to individuals**, and the template says so. | cash 10, bonds/deposits 35, shares 35, gold 15, property 5; 12 months of spending in cash first | no fixed return: the aim is resilience |
| **Patient compounder** | Warren Buffett's stated instruction for his wife's inheritance (2013 shareholder letter): 90% in a very low-cost S&P 500 index fund, 10% in short-term government bonds. | shares 90, bonds 10 | S&P 500 about 10–10.5% a year in dollars since 1957 incl. dividends; Berkshire under Buffett about 19.7–20% since 1965 (one exceptional record, not what an index fund gives); Nifty 50 total return about 11–12.5% over 20 years |
| **Index and forget** | John C. Bogle, *The Little Book of Common Sense Investing*: the market gives its return minus your costs; cost is what you control. 60/40 as the classic start. | shares 60, bonds 40 | 60/40 about 9–10% a year in dollars over 50 years |
| **All seasons** | Ray Dalio / Bridgewater's All Weather idea: balance risk across growth, recession, inflation and deflation. Public replicas: about 30% shares, 55% bonds, 15% gold and commodities (silver stands in for commodities here). | shares 30, bonds 55, gold 8, silver 7 | about 9.5% over 50 years (against 9.6% for 60/40, with smaller falls); about 8.25% from 1984 with a worst fall near 22%; Bridgewater's own fund about 7.5% since 1996 |
| **Four quarters** | Harry Browne's Permanent Portfolio: equal parts shares, long bonds, gold and cash. | 25 / 25 / 25 / 25 | US data from 1972 about 8–9.4% a year, worst year near −4% against −37% for shares; about 6.4% a year over 2013–2022 |
| **Indian household core** | A common pattern among Indian salaried families built from EPF/PPF, an equity SIP and gold bonds. Not a named investor's system. | bonds/deposits 40, shares 40, gold 15, cash 5 | Nifty 50 TRI about 11–12.5% over 20 years (one 2026 analysis found the latest 20-year window below 10%); gold about 11–15% a year in rupees; debt instruments near 7.5%; CPI about 5–6% (informal) |

Links are kept with each template in `packages/core/src/planTemplates.ts` (`sources`). All figures are from secondary sources found by search (Motley Fool, Of Dollars and Data, AlphaCubator, Monevator, Freenance, Finnovate, Business Standard, Yahoo Finance, JPMorgan's own letter); **none was checked against a primary dataset**, and the templates show them as "about", with the period and a standing caveat.

## 2. How a template changes the plan

* **Choosing one** lays its settings (emergency months, cover multiples, withdrawal rate, return assumptions, risk profile) over the person's own, and makes its mix the plan's target. Every setting can still be edited afterwards.
* **Guardrails** (emergency fund in months, saving rate, loan repayments as a share of income, share of shares/bonds/gold/cash) are measured against the person's real accounts and transactions. Met: an encouraging line. Missed: a plain sentence that says what is asked and why. Not enough records: "Not enough records yet", never a guess.
* **Reading about another template** does not choose it: the page shows what choosing it *would* give (mix, projection, guardrail status) from the same engine.

## 3. Making your own

A short questionnaire turns into a template, the same way every time (`designTemplate`):

| Answer | Effect |
|---|---|
| The biggest fall you could sit through | share in shares = fall ÷ 50% (shares have fallen by about half in bad years) |
| What you would do if markets fell a quarter | sell ×0.7, wait ×1, buy ×1.1 |
| What matters most | safety ×0.8, growth ×1.1; gold 10, 8, 5 or 15 for safety, steady, growth or surprises |
| Years until the money is needed | a ceiling on shares (15% under 3 years, 35% under 5, 50% under 7, 65% under 10, 90% beyond), applied last, so a brave answer cannot put money needed soon at risk |
| Steady or uneven income | uneven: at least 9 months of cash, loan repayments under 25% |
| Things you would never hold | those classes are zero |

The template then states, in the person's own terms, the psychology it assumed, what it asks of them, and the guardrails. It is saved privately to the person who made it (table `plan_templates`) and can be edited or deleted.

## 4. Tested

`packages/core/src/planTemplates.test.ts` (mixes add to 100, documented allocations match the sources, designed mixes are whole and deterministic, short money is never put at risk, guardrails read correctly) and `apps/api/test/plan-templates.test.ts` (list, choose, preview another, create, edit, delete, privacy between people).

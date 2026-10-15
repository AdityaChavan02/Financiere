# Everything skipped or left open

Kept honest and current. Updated 2026-10-15 after Phase 4. Each line says why, and where it will be done.

## Asked for, not built yet

| Item | Why it is open | Planned |
|---|---|---|
| Assistant: token / cost meter, streaming replies, voice | Screen, confirm cards and follow-ups are done (5c); replies arrive whole and no cost is shown | Phase 6 |
| Insights worded by a language model; search by meaning needs an embedding model configured | Insights are rule-based with evidence (5c); semantic search is off until `EMBEDDING_MODEL` is set | Phase 6 |
| Learned categorising from your own corrections | Not started | Phase 6 |
| Merge of duplicate pending transactions | Not started | Phase 6 |
| "Fast executing model" routing (small model for simple actions) | Needs the assistant first | Phase 6 |
| Connector framework: AMFI prices, bank connections, market data | Each needs the owner's own third-party account | Phase 7 |
| OCR bill autofill and scanned statement import | Not started | Phase 8 |
| Speech to text and text to speech | Not started | Phase 8 |
| Scheduled automatic reports | Not started | Phase 8 |
| SaaS billing (provider-agnostic, off until a gateway and prices are chosen) | Waiting for the owner's gateway and prices | Phase 9 |
| Email or push delivery of alerts and reminders | Needs SMTP or a push service | Phase 9 |
| Reset financial data | Not started | Phase 9 |
| Desktop and mobile app shells | Not started | Phase 9 |

## Review passes not run as separate passes

| Item | Reason |
|---|---|
| hallmark (anti AI slop) | Not run |
| UI Designer, minimalist-ui, design-taste-frontend | Run or read; most of their rules are for marketing pages and some conflict with decisions already taken (one icon family kept; Geist kept). Applied: no em-dashes in copy, contrast, empty and error states |
| Code Reviewer, code-review-excellence, code-review-and-quality (three variants) | Restate checks already covered by `/code-review` at high effort plus the engineering review |
| UX Researcher | Done as a heuristic review only. No real users were involved, so no usability data exists yet |
| Superdesign | Used as inspiration only: its licence is unclear |

## Built, but shallower than the final goal

| Item | What is missing |
|---|---|
| Per-person budgets (BudgetShare) | Spend already follows each person's visible accounts; separate private budgets are not modelled |
| Sign-in links by email | Links are handed over by the owner; SMTP delivery is not built |
| Single sign-on | Tested against an in-test provider only, not a real one |
| Passkeys | Need a host name, not a bare IP address |
| Holdings | Rates are typed in by hand; no live feed |
| Policies | The premium is not linked to a bill, so paying it does not close a bill |
| Properties | Not linked to a loan account or a valuation history |
| Dashboard figures | Received and spent are produced by two endpoints that share one rule; not merged |
| Sankey | One source to many outflows; multiple income sources are not drawn separately |
| Search | Matches names and amounts; no typo tolerance or meaning, no index for very large ledgers |
| Board | One person edits at a time (a second editor is told to reload); no live cursors, no image upload, no export as an image |
| Mobile | Every main page is checked for overflow at phone width; there is no run on a real phone |

## Flags that stay

- "Financer" is probably an existing trademark; a lawyer should check before any public use.
- Clean-room status (no Sure code copied) still needs a lawyer's confirmation.

## Added after the Plan v2 pass (2026-10-15)

| Item | State |
|---|---|
| Personalised investment advice | Not built, deliberately. The model mix is generic by span and appetite, names asset classes not products, and every figure is an editable assumption. In India, personalised advice needs SEBI registration as an investment adviser: the owner's lawyer should confirm the wording before any public release |
| Real return data per instrument | Returns are typed assumptions, not live. Holdings and investment prices stay manual until the connector phase |
| Tax-saving guidance (80C, 80D, NPS 80CCD) | Not built |
| Generational view beyond 75 years, trusts, wills as structured data | A will is a document you store; nothing structured |
| Payee cleaning is by rules, not learned | It handles the common UPI, IMPS, NEFT, ACH and card formats; unusual banks may show raw text |
| Category "AI" suggestions | History and keyword based today; the assistant model will refine them in Phase 5 (assistant) |
| Pots do not move real money | They record what you have set aside; linking a pot to a transfer is not built |

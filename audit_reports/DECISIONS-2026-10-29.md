# Decisions recorded 29/10/2026

These are the owner's answers to PLAN-V6 section 10 (round-2 questions). They override the bracketed defaults there where they differ. Anything not listed here uses the bracketed default.

| # | Decision |
|---|----------|
| All | Every bracketed default in PLAN-V6 section 10 is accepted ("default to all"). |
| Order | Execute R0 (parsing benchmark), then R1 (statement intake with account details), then R2 onward as written in PLAN-V6. |
| Licence rule | **Everything built or bundled must be free to use, sell and bundle.** Allowed: MIT, Apache-2.0, BSD, ISC, CC0, public domain, CC-BY with attribution, OFL fonts, our own work. Not allowed: GPL/AGPL, CC-BY-NC, "research only", paid or metered services, anything whose licence was not read on its own page. Each item is logged in `docs/third-party/LICENCES.md`. The product will be sold later, so this is checked at the moment something is added, not at the end. |
| R2-9 (overridden) | The voice pill is **on by default**. The person can switch it off in Settings. |
| R2-16 (overridden) | Tester licences last **3 months** (not 1 year). Issued with `scripts/issue-license.mjs`, bundled with `--license=<folder>`. |
| R2-14 (overridden) | Languages: the **10 most-used languages in India** (by first-language speakers, Census 2011: Hindi, Bengali, Marathi, Telugu, Tamil, Urdu, Gujarati, Kannada, Odia, Malayalam) **plus the official language of every state** (for example Punjabi, Assamese, Konkani, Meitei, Mizo, Kokborok, Nepali, Kashmiri, Dogri, and English where it is the state language). A language is switched on only after (a) a commercially free speech and text model exists for it and was measured on our own phrases, and (b) a native speaker has reviewed the wording. Hindi and Marathi come first. |
| Cloud AI | Kept in the plan document only. **No cloud AI work now.** It is built later, and only when the person configures it in Settings. Nothing in the product calls a cloud model by default. |

## What is done against these (29/10/2026)

- R0: parsing benchmark, 16 real file shapes, 100% exact and proven (`apps/api/test/parsing-benchmark.test.ts`, `PARSING-BENCHMARK.md`).
- R1 server side: statement details reader, one shared bank detection, grouping of statements into accounts, multi-file intake (`POST /api/import/intake`, up to 200 files, one bad file never stops the rest), sealed `account_details` table (migration 040) with current value plus history and no duplicates, masked read with audited reveal (`GET /api/accounts/:id/statement-details`), backup and restore round trip under a new key.
- R1 still to do: the setup screen that uses intake (this is R2 step 3).

## Known test failures that are not from this work

`apps/api/test/home.test.ts` (5 tests) depends on today's date: near the end of a month its "+N days" fixtures cross into the next month. `test/scale.test.ts` has two timing limits that fail on a busy machine. `test/desktop-remember.test.ts` (2 tests, "sign out forgets this computer") fails at the previous commit too. All of these failed with R1 stashed, so they predate it. To be fixed in a separate pass.

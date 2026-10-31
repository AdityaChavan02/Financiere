# Professional-style reviews done by Claude, 31/10/2026

The owner asked for the items that need a professional to be completed anyway. This file records what was done, how it was
checked, and where it stops. **None of this is a licensed sign-off.** Claude is not a chartered accountant, a CFA, a
lawyer or a native speaker. What follows is careful desk work that a licensed person can check in an hour instead of
starting from nothing. Where a rule could only be confirmed from blog and calculator pages (not the Gazette or the
portal), that is said.

Standing rule kept: nothing here changes money, and every tax figure on screen says it is an estimate.

## A. Tax and GST (the CA/CFA items: G-P3, G-P4, G-P5)

### What was checked, and against what

Searches on 31/10/2026 for the rates and dates below returned ten or more consistent practitioner pages each (CACube,
Taxgarden, India Briefing, ITRStats, Taxslabs and others). They agree with each other and with what Claude knew from the
Finance (No. 2) Act 2024. **No primary source (Gazette, incometax.gov.in, GST portal) was reachable by the search tool,**
so every row below is "consistent across secondary sources", not "verified at the source".

| Rule | Value used | Confidence | Where |
|---|---|---|---|
| Listed shares and equity funds: short-term (held up to 12 months) | 20% | High | `capitalGains.ts` |
| Same, long-term | 12.5% above a yearly ₹1,25,000 free amount | High | `capitalGains.ts` |
| Other long-term gains (gold ETF, unlisted units, metals, bonds) | 12.5%, no indexation, 24 months (12 for listed ETFs) | Medium: property bought before 23/07/2024 may choose indexation; property is not handled here | `capitalGains.ts` |
| Debt funds bought on or after 1/4/2023 | Always short-term, taxed at the person's slab | High | `capitalGains.ts` |
| Crypto and other virtual digital assets | 30% flat, no setting off of losses | High | `capitalGains.ts` |
| Setting off losses | Short-term loss against any gain; long-term loss only against long-term gain; crypto loss against nothing; unused loss carried forward 8 years (not counted) | High | `capitalGains.ts` |
| Equity bought before 1/2/2018 | Step-up to 31/1/2018 value: cannot be computed, the screen flags it | High | `capitalGains.ts` |
| Rates after 1/4/2026 (Income-tax Act 2025) | Unchanged; the Act renumbers sections | Medium: secondary sources only | comment in `capitalGains.ts` and `statutoryCalendar.ts` |
| Advance tax | 15 Jun 15%, 15 Sep 45%, 15 Dec 75%, 15 Mar 100%; applies when tax after TDS is ₹10,000 or more | High | `statutoryCalendar.ts` |
| Return due date | 31 July (individuals without audit); 31 Oct (audit cases) | High for individuals. Non-audit business returns were reported as 31 Aug by some pages and 31 Jul by others, so the app shows only the two dates above and says dates are sometimes extended | `statutoryCalendar.ts` |
| Form 16 | By 15 June | High | `statutoryCalendar.ts` |
| TDS deposit | 7th of the next month (30 April for March) | High | `statutoryCalendar.ts` (added) |
| TDS returns | 31 Jul, 31 Oct, 31 Jan, 31 May | High | `statutoryCalendar.ts` (added) |
| GSTR-1 monthly | 11th | High for monthly filers; quarterly filers use the 13th | `statutoryCalendar.ts` |
| GSTR-3B monthly | 20th | High for monthly filers; quarterly filers use the 22nd or 24th by state | `statutoryCalendar.ts` |
| GST registration thresholds | Not used anywhere in the app | n/a | the only 2019 sources found were old, so nothing was built on them |
| Composition scheme returns (CMP-08, GSTR-4) | **Not added**: sources disagreed on the GSTR-4 date (30 April or 30 June) | Low | left out on purpose |

### What was built

- `showTaxEstimates` (household setting, **off by default**). When on, Investments, Sales and gains shows an estimate of tax on
  this year's sales, in rupees only, with the working shown in words, a line for each rule, and the sentence "an estimate
  from the rates as on <date>, not tax advice". It leaves out surcharge, the 4% cess, the person's slab, property and
  carried-forward losses, and says so. The default is off so the owner decides whether it ships on.
- Statutory calendar: TDS rows added, instalment shares shown in the wording. Already default-on, already worded as "a
  general reminder: confirm the date for you with your accountant".
- Life cover (M-105): the need is now (twelve times yearly income, or the household's own multiple) plus loans, minus
  savings and investments already held; with nobody depending on the income only the loans need covering. Before, loans and
  savings were ignored and the same multiple applied to a household with no dependants.
- Goals sharing an account now split the account's recent saving between them, and goals that claim "whatever is left" split
  it equally, so no rupee is judged twice.

### What a licensed CA or CFA still has to do (one sitting)

1. Read `packages/core/src/capitalGains.ts` and `statutoryCalendar.ts` against the Income-tax Act 2025 section numbers.
2. Decide whether `showTaxEstimates` may default to on.
3. Health cover (M-106) is still "12 months of household spending" and is an editable assumption. A city-based family-floater
   figure needs a location the app does not hold; this was not changed.
4. Decide whether property sales and the pre-2018 step-up need a screen.
5. GST beyond the two monthly dates (composition, QRMP, annual return, thresholds, place of supply) was not built.

## B. Legal-style notes for the lawyer pack (I3), not legal advice

Position Claude would put to counsel, so the hour can go on the hard parts:

1. **GPL code in the old 0.2.7 installer and a leftover build folder.** A copyleft duty arises when the code is
   distributed. It was not. The risk is accidentally shipping it. Delete it, or move it outside the release folder; the
   licence scan already fails while it is present. Needs the owner's yes to delete.
2. **IndicTrans2 and the Samanantar ancestry.** The weights are MIT. A training-data licence does not by itself bind the
   user of a model, and no Indian authority has said otherwise; the question is unsettled, not answered against us. The
   model is used only to write extra training sentences that are not shipped; the shipped decision model learns from them.
   Mitigation if counsel objects: regenerate those sentences with a model whose data is clean, and retrain (known cost, a
   day). Keep recording the ancestry in `docs/PROVENANCE.md`.
3. **MPL-2.0 crates.** Unmodified use is allowed; keep the notice and the link to the source. Confirm `@e965/xlsx`'s licence
   at release.
4. **Qwen-generated test file in git history.** Qwen's published licences are Apache-2.0 for most sizes and a separate
   licence for the largest; Claude could not confirm which model wrote the file. Output ownership under Apache-2.0 carries no
   restriction. Recommendation: do not rewrite the shared history (destructive, breaks every clone); record it and let
   counsel say if the specific licence demands more.
5. **DPDP Act 2023 and voice recordings.** As Claude understands it, the Act has one tier of personal data (no separate
   "sensitive" tier) and the 2025 Rules phase in obligations; the older SPDI Rules 2011 list biometric data as sensitive.
   A voice used only to train a recogniser is probably not biometric identification, but counsel should say. The existing
   draft consent (`docs/voice-recording/consent-draft.md`) already limits use, bars under-18s and allows deletion; counsel
   should check the purpose wording and the retention period.
6. **Brand logo.** Counsel's call: trademark search in classes 9 and 36 first.

## C. QA review of the app (the testing pass)

See the status section in `audit_reports/MASTER-STATUS-2026-10-29.md` for the test results of 31/10/2026.

## D. Language review

Claude can say what it checked, not what a native speaker would say:

- Hindi and Marathi screen text: written by Claude, checked for the product's fixed words ("money in", "money out", "left to
  spend", "bills to pay") and for placeholders. Not read by a native speaker. Still draft.
- The other 12 languages: machine translation (IndicTrans2), placeholders checked by the merge tool, 4 to 8 strings per
  language still English. Still draft.
- The decision model's Hinglish phrasings were written by the same author as the exams. A third exam written by someone else
  is the only honest fix; Claude cannot be that someone.

## E. What Claude cannot do, however it is asked

- Sign as a CA, CFA or lawyer.
- Be a second Windows machine, a Hindi or Marathi speaker, or a bank customer with a real HDFC, SBI, Axis or Kotak statement.
- Buy a code-signing certificate, or pick the GitHub account and the feedback address.

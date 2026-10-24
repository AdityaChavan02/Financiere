# Plan v3: accuracy of import and categorisation

Written after PLAN-V2 P0 to P3 were built and tested. PLAN-V2 is the schedule; this file is the set of new,
deliberately different approaches to the two things the owner cares most about: statements that add up, and
categories that are right without the person doing the work.

Principle for all of it: the product keeps nothing and sends nothing. Every idea below is local, deterministic and
testable on the synthetic corpus. None needs a cloud model. Each idea is judged by a number on the corpus, not by
how it reads.

## 1. Ideas, and why each is different from the usual approach

| # | Idea | The usual approach | Why this one is different |
|---|---|---|---|
| A1 | **Repair by proof, not by guess.** When a statement breaks at line k, enumerate every single-cause repair (flip one sign, move one decimal point, swap the debit and credit cells, drop one duplicated row, insert one missing row whose amount closes the gap). Offer a repair only if it is the **only** one that makes every row and the closing balance agree. | Heuristic fixers that suggest the most likely cause and let the person guess. | The arithmetic is the referee. A repair is either provably the unique explanation or it is not offered. |
| A2 | **Continuity chain across imports.** Each batch records its period, opening and closing. For each account, batches are linked when one closing equals the next opening and the periods are adjacent. A gap or an overlap is named on the account. | Duplicate detection by row key only. | Catches a missing month, a half-imported household, and a re-import of an old file, none of which a per-file check can see. It is also the data-quality gate ("your data ends on the 14th"). |
| A3 | **Layout memory that must re-prove itself.** Remember the column mapping that last verified for a header shape. Reuse it on the next statement only if the arithmetic verifies again; otherwise infer afresh. | Remember the mapping blindly, or never remember it. | Survives a bank changing its banner or column names, and never trusts a remembered mapping the numbers do not back. |
| A4 | **Decode UPI handles, not just words.** A UPI narration carries a payee handle (`zomato@ybl`). The handle suffix names the payment app, and the local part names the merchant. Both feed the categoriser. | Matching only the free-text description. | Indian UPI statements are mostly handles. The same merchant reads very differently in different apps; the handle is the stable part. |
| A5 | **A naive Bayes model trained on the household's own history.** Each correction becomes training data, not a one-off rule. Tokens come from the cleaned payee, the amount band, the weekday and whether the payment recurs. The model only answers above a confidence margin, and says it guessed. | A growing rule list, or a global model trained on other people's data. | One correction improves every similar payee, not just the one it names, and stays entirely on the household's own data. Retraining is a few milliseconds, so it is immediate. |
| A6 | **Cadence as evidence.** A payee that recurs about monthly with a stable or slowly moving amount is evidence for a bill or subscription, even when the name is unknown (an electricity board with a changing bill). Cadence becomes a token for A5. | Name-only matching. | Bills are the most common uncategorised items in Indian households, and their names are often unreadable. |
| A7 | **Every category shows its reason.** Provenance is one of: a dictionary entry, a rule, a learned correction, a model guess (with its margin), or nothing. The person can see which, and undo it in one step. | A category with no history. | A wrong answer can be traced and corrected in place, which is what makes a person trust the rest. |
| A8 | **Test by mutation, not only by examples.** The generated statements are perturbed (dropped rows, flipped signs, reordered same-day rows, shifted dates) and the gate must catch every perturbation that changes the money, and must accept every one that does not. | Hand-picked examples only. | Measures the failure modes a real statement will throw, rather than the ones we thought of. |

## 2. Status (measured on this build)

| # | Status | Where it lives | What the numbers say |
|---|---|---|---|
| Gate | Built, tested | `packages/core/src/import/gate.ts`, `POST /api/import/commit` | Refuses a statement whose balance chain breaks, names the line, writes nothing. No-balance files are written as unverified. Owner rule kept: no "import anyway". API tests: 6 in `import-gate.test.ts`. |
| A2 | Built, tested | `packages/core/src/import/continuity.ts`, `GET /api/import/continuity` | Names gaps, overlaps and balances that do not carry over, between each account's statements. Migration 035 stores each batch's period and balances. |
| A4 | Built, measured | `payee.ts` (`handleOf`), `merchantDictionary.ts` (`findMerchantByHandle`, `handleIsBrand`) | Handles such as `zoma@ybl` now name Zomato; the payment app is read from the bank domain. Corpus stays at 100% correct. Hard set: 36 right of 37 answered (was 33 of 34). Remaining miss: a conglomerate name (Reliance Industries) that the dictionary files under groceries. |
| A5 | Built, measured, low coverage | `householdModel.ts`, wired into `categorise.ts` (source `model`) and `categorise-service.ts` | Trained on the household's own categorised history. Leave-one-merchant-out over the dictionary: 4 of 342 answered, all 4 right. The ceiling is 70 of 342, because most dictionary merchants share no word with another in their category. Its real value is a household's repeated words, shown by the end-to-end API test (a new coffee shop goes under the household's coffee category as a labelled guess). Real coverage needs real statements. |
| A6 | Built, tested | `householdModel.ts` (`recurringPayees`, `rec:yes` feature) | Monthly payees with a changing amount are detected and given a feature. Tested on synthetic payment series; not yet measured on real bills. |
| A7 | Built, tested | `categorise.ts` `why`, `categorized_by = 'model'` (migration 038), a "Guess" badge on Transactions | A model answer is labelled as a guess, with the instruction to check it. |
| Import uses categoriser | Built, tested | `routes/importing.ts` commit calls `categoriseRows` | The import path now uses the same categoriser as everything else (closes the C-052 gap for plain statements). The other formats (QIF, OFX, PDF, scans) still use their own path; see below. |
| Dates | Built | `lib/money.ts` `dateLabel` | Every date a person sees is DD/MM/YYYY, from the one formatter. |
| Dr/Cr column | Built (UI) | Import and Onboarding mapping | The flag column, which the core already reads, can now be chosen on screen. |

Not built in this round, with reasons:

- A1, repair by proof. The analyser already offers the common repairs, and the single-cause uniqueness search is the next
  piece. Not started.
- A3, layout memory that re-proves itself. Not started.
- A8, mutation tests on the gate. The layout generator and the damage tests already cover the main cases; a dedicated
  mutation suite is not written yet.
- Staged formats (QIF, OFX, Mint/YNAB/Actual, PDF, scans) still commit through their own path. They carry no per-row
  balances, so they can only be labelled unverified, and their commit does not yet run the gate.

## 3. Measures

- Import: a broken statement is refused and nothing is written (API test). A statement with balances that add up is
  recorded as verified to the cent, with its period and opening and closing balances.
- Categorisation, corpus (synthetic, optimistic by design): 884 of 886 expected lines answered, all 884 right, no wrong
  answers on people or unknown shops. Hard set (lines nobody tuned for): 36 of 37 answered right.
- Household model, leave-one-merchant-out: 4 of 342 answered, 4 right. Threshold chosen on this run: at a lead of 0.2 to
  0.6 it answered 16 with 12 right, so it was set to 0.8 (answers only when clearly sure).

## 4. Not done, and why

- Anything that sends statement data to a model provider. The product's position is that data stays on the computer.
- A learned model trained on other people's statements. Not legally or ethically available to us, and not needed.

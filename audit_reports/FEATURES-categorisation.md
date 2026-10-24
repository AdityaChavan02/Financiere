# Categorisation audit (scratch) — Financiere

Method: read-only. Everything below cites file:line as of 2026-10-23. "EXEC" = I ran the code on the sample (probe via tsx, deleted afterwards). "STATIC" = reasoned from code, not executed. "UNVERIFIED" = not established.
Severity: CRIT (breaks the core promise) / HIGH / MED / LOW. Verdict = could it be removed or merged?

## 0. How a category actually gets assigned (precedence, as built)

| Moment | Order of sources | Evidence |
|---|---|---|
| Statement import (CSV/XLSX) | 1) onboarding "learned" hint (exact fingerprint) → 2) user's own rules, first match → 3) nothing (uncategorised) → then a full `runRules` pass over the batch | importing.ts:105-118, :151 |
| Import of other formats (Mint/YNAB/Actual/QIF/OFX/PDF) | category text from the file, created in the household if missing, stored as `user` + locked; then `runRules` | import-service.ts:424-436 |
| New transaction typed by hand | person's choice (locked) → `runRules` for that row | transactions.ts:183-229 |
| Edit transaction | whatever the form sends is locked as hand-set | transactions.ts:252-282, TransactionForm.tsx:163 |
| Scan draft | rules, else most-used category for the same payee text | scan.ts:88-112 |
| Suggestion chips in the form | history for same payee → keyword catalogue | suggest.ts:72-95 |

NOT in the path at all: the 282-node keyword catalogue (only `/api/suggest` calls `suggestFromText`, suggest.ts:84), embeddings (search only, semantic.ts:40-83), any LLM, any default rule set (seed.ts calls only `applyCatalogue`, seed.ts:43).
Conflict rule: earliest rule in (priority, created_at, id) that sets the attribute wins; later ones are "skipped" (ruleEngine.ts:202-209; rules-service.ts:36). No-match: row stays NULL, `categorized_by=''`. User correction: category + lock, no learning (see C-034).

## A. Catalogue and category data

**C-001 Built-in category tree (282 nodes)** — Available
- Does: ships income/expense/transfer outline, depth to 4. Evidence: categoryCatalogue.ts:62-348 (282 non-blank outline lines; no duplicate names).
- Flaws: (a) Same idea in several places: EMI lives in "Loan EMI", "Home loan EMI" (under Rent & housing :127), "Vehicle loan EMI" (:177), "Credit card EMI" (:283); insurance in "Insurance" plus "Home insurance premium" (:130), "Vehicle insurance premium" (:178); "Kids clothing" (:220) vs "Kids' clothing" (:226); "Books & stationery" (:208) vs "Books & magazines" (:236); "Fines & penalties" (:337) vs "Challans & fines" (:182); "Memberships & clubs" (:268) vs "Clubs & memberships" (:251). A person cannot know which is "right"; reports split one real thing across nodes. (b) Income tree contains non-income: "Reimbursements" under Salary (:69), "Capital gains" under Interest & dividends (:81), "Insurance claim received", "Tax refund". (c) "Investments" is kind=expense (:300 under #expense) although buying a unit is not spending. (d) No tax-head, business/personal, capital/revenue, GST, TDS, 80C/80D/80G/24(b)/HRA information anywhere. (e) 282 nodes is a lot for the "make it simpler" goal; ~14 roots with 3-4 levels is what a person scans through.
- Severity: HIGH (a, d), MED (b, c). Verdict: KEEP the idea, MERGE duplicates (cut to ~120 canonical leaves, move tax/business meaning into tags/attributes, see §D).

**C-002 Search words per category (`| a, b, c`)** — Available
- Does: feeds picker search and the keyword suggester. Evidence: categoryCatalogue.ts:463-500, :507-509.
- Flaws: only the `words`, never the category *name*, are matched by `suggestFromText` (:515-523) → "salary" finds nothing (EXEC: "NEFT CR-…-TCS LIMITED-SALARY APR" → no suggestion). Brand lists are tiny and Western-skewed in places; 5+ char words match as substrings (:519). Words are hard-coded in source, not editable per household.
- Severity: MED. Verdict: MERGE with C-037 (one matcher, one data source).

**C-003 Stable key + idempotent apply** — Available
- Does: adopts existing categories by `system_key` or by sibling name, never duplicates. Evidence: category-catalogue-service.ts:17-102, 017_category_tree.sql.
- Flaws: none material found; adoption by name only under the same parent (:55). Verdict: KEEP.

**C-004 Category kind (income/expense/transfer)** — Available
- Evidence: 001_core.sql:61; categories.ts:105 (PATCH may change kind).
- Flaws: kind is never validated against the transaction sign when assigning: transactions.ts:252-259, bulk-categorize :431-448, rule `assertRefs` (rules.ts:113-148) only check existence; the UI narrows the picker (Transactions.tsx:405) but the API allows a salary category on a debit, then income reports go negative. PATCH can flip a category's kind with transactions already filed. Severity: MED. Verdict: KEEP, add server-side sign/kind check.

**C-005 Tree depth / parent move guard** — Available — categories.ts:86-101 (cycle + max 8 levels). Flaws: none found. KEEP.

**C-006 Root colour** — Available — categoryCatalogue.ts:25-60. Cosmetic. Verdict: MERGE into C-007 (one "appearance" step) or drop colours below root. LOW.

**C-007 Icon chosen from the name** — Available — categoryCatalogue.ts:351-441 (~85 regexes, first match wins). Flaws: order-dependent; e.g. "Mobile phone" hits `mobile|phone|recharge` before laptop rule (:373, :401) by design but "Mobiles & tablets" gets smartphone — fine; `/bar|pub/` (:363) matches "Bar" inside "Bank charges"? `bar` is not in "bank". "Bags" contains `bag`→shirt OK. LOW. Verdict: REMOVE as a feature to maintain; a fixed icon per root is enough.

**C-008 Create custom category** — Available — categories.ts:52-72. Flaw: duplicate sibling name raises a unique-index error (017_category_tree.sql:7); this handler has no 23505→409 mapping (tags/merchants have one, organise.ts:23-27) → UNVERIFIED whether the global handler maps it. LOW. KEEP.

**C-009 Edit/move category** — Available — categories.ts:82-125. Flaw: kind change unchecked (see C-004). LOW. KEEP.

**C-010 Delete category (+ move to)** — Available
- Evidence: categories.ts:131-168; 001_core.sql:113 (rules.category_id ON DELETE CASCADE), 001:123 (budgets CASCADE), 007_organise.sql:61 and 001:89 (SET NULL).
- Flaws (STATIC, high confidence, not executed): (1) rules created in the full form or by "from payee" store the category inside JSON `actions` (rules.ts:190-208, :381-385) and have `category_id NULL`; delete-with-move only repoints the column (categories.ts:145-149), so those rules keep the dead id and the next `runRules` `UPDATE transactions SET category_id = <dead id>` (rules-service.ts:242) violates the FK → the post-import rule pass (importing.ts:151) throws after the import is already committed. (2) Delete without move CASCADE-deletes simple rules silently but leaves full-form rules dangling. (3) `moveTo` re-points `transactions` but not `transaction_splits` (SET NULL) so split parts silently lose their category. (4) Rows left `categorized_by='user'` with NULL category.
- Severity: HIGH. Verdict: KEEP, fix by re-pointing JSON actions/conditions, splits, hints in the same transaction.

**C-011 "Add the full tree" button** — Available — Categories.tsx:71-79, categories.ts:75-80. Flaw: all-or-nothing 282 nodes; no "essentials only". LOW. MERGE into first-run setup.

## B. Reading the bank text

**C-012 Text normalisation** (`normalizeText`) — Available — rules.ts:31-39. Lower-case, strips accents, keeps `[a-z0-9@.\-+/ ]`. Flaw: deletes all non-ASCII (Devanagari, Tamil merchant names become spaces → empty needle never matches; rules.ts:36) — fine for English bank text, bad for regional-language narrations/notes. LOW-MED. KEEP.

**C-013 Payee cleaner** (`cleanPayee`) — Available
- Evidence: payee.ts:188-235, tests payee.test.ts (16 cases, all passing).
- EXEC results on real shapes not in the tests: ICICI `UPI/123456789012/Payment from Ph/swiggy@ybl/ICICI Bank` → **"Ph"**; `IMPS-P2A-412345678901-RAHUL SHARMA-HDFC-RENT MAY` → **"P2a"**; `BIL/BPAY/000123456789/BESCOM` → **"Bpay"**; `ATM WDL SBI ATM 12345 PUNE` → **"Pune"**; `UPI/…/PAYTM-12345678@paytm/Paytm Wallet` → **"Wallet"**; `ACH D- HDFC LTD-LOAN A/C 12345678` → **"Ltd Loan A"**; `CRED CLUB credbill@axisb` → "CRED CLUB credbill"; `POS …1234 HP PETROL PUMP PUNE` → "Hp Petrol Pump Pune" (branch/city stays in the merchant identity). `UPI-GOOGLEPAY-…-Dinner` returns the free-text note "Dinner" as the payee (payee.test.ts:14).
- Flaws: first-plausible-part heuristic; no list of known merchants/billers; person-to-person UPI vs merchant not distinguished; rail words list (payee.ts:6-70) lacks P2A/P2M/BPAY/WDL-type codes. Result is shown (payeeClean) and used for suggestions but **rules and hints match the raw string, not the clean name** (rules-service.ts:177-189; merchant-hints.ts:4-14), so cleaning does not improve categorisation at all.
- Severity: HIGH. Verdict: KEEP (needed), but REPLACE heuristic with a ranked pipeline: biller/merchant dictionary → VPA handle → structured-field parser per bank format; and make it the single input to every matcher.

**C-014 Merchant fingerprint** (`merchantFingerprint`) — Beta (only feeds C-034) — merchant-hints.ts:4-22. HMAC-SHA256 of an exact normalised string; privacy-friendly. Flaw (EXEC): same merchant yields different keys per narration shape: `upi swiggy swiggy payment from phone` (HDFC), `upi payment from ph swiggy icici bank` (ICICI), `upi swiggy` (the unit test's shape); POS keeps the masked card `pos 4829xxxxxxxx1234 …` (alnum, not stripped by `\b[0-9]{6,}\b`, :8) so it changes per card/city. A hint learned from one row essentially never matches the next statement. Severity: HIGH. Verdict: MERGE into the payee identity of C-013 (fingerprint the cleaned merchant key, not the raw text).

## C. Rules engine

**C-015 Text conditions** (payee/memo/notes × contains/equals/starts_with/regex/is_empty) — Available — ruleEngine.ts:87-104. Flaws: `contains` is raw substring on normalised text, no word boundary: "ola" ⊂ "coca cola"; "uber" ⊂ "uberdoodle"; "hp" ⊂ "chp…". Rules see `payee` = raw narration at import (importing.ts:115). Severity: MED. Verdict: KEEP; add "whole word" default.

**C-016 Amount condition** — Available — ruleEngine.ts:112-133. Absolute value only; sign lives in separate `type`. Entering amounts in minor units is a UI concern (validate: "whole numbers of minor units" ruleEngine.ts:266) — people will write 500 meaning ₹500 and get ₹5. MED (UI). KEEP.

**C-017 Select conditions** (type/merchant/category/tag/account) — Available — ruleEngine.ts:134-155. At import pre-insert these are evaluated against blank facts (rules-service.ts:58-70) then re-evaluated by `runRules` — two evaluations of the same rule can disagree. LOW. KEEP.

**C-018 Condition groups** (all/any, one nesting) — Available — ruleEngine.ts:159-163, :283-297. Flaw: nothing evaluates or shows overlaps. LOW. Verdict: MERGE into plain "any of these words" for 95% of cases; keep groups hidden under "advanced".

**C-019 Safe regex** — Available — rules.ts:43-51. Blocks only `(…+…)+` shapes (regex `\([^)]*[+*][^)]*\)[+*{]`); alternation-overlap like `(a|aa)+` is not caught → UNVERIFIED hang risk. MED. Verdict: REMOVE regex from the UI; use contains/starts-with/whole-word.

**C-020 Rule actions** (set_category, add_tags, set_merchant, set_payee, exclude, set_kind) — Available — ruleEngine.ts:33-41. Flaw: `set_kind` allows only standard/one_time (:39) so a rule can never mark `investment_contribution`, yet insights/reports treat only that kind as "saved, not spent" (insights-service.ts:120-126, home.ts:56-58, reports.ts:56) → a SIP debited from a bank to an AMC and categorised "Mutual funds & SIP" is spending in those views unless it matches a linked investment account (STATIC; the transfer matcher sets the kind, transfers-service.ts:112-115). MED-HIGH. KEEP; split: category rules vs "behaviour" rules.

**C-021 First-wins / claims / stop** — Available — ruleEngine.ts:195-238. Flaw: ties (every new rule is priority 100: rules.ts:383, Rules.tsx:499, FullInput default rules.ts:44) fall to creation order (rules-service.ts:36) — a broad rule ("amazon") created before a specific one ("amazon prime") silently shadows it; no specificity ordering, no shadow/overlap warning. HIGH. Verdict: KEEP, replace "order by hand" with "most specific wins".

**C-022 Effective date** — Available — ruleEngine.ts:197. Rarely needed. Verdict: REMOVE (YAGNI) unless a CA use-case is shown.

**C-023 Hand-set locks** (`locked_attrs`) — Available — 010_budget_transfers_rules.sql:82-83; ruleEngine.ts:204; transactions.ts:270-281.
- Flaws: (1) **Any edit locks everything**: TransactionForm always sends `categoryId: categoryId || null` (TransactionForm.tsx:163) and the server locks every attribute present (transactions.ts:271-276) → fixing a typo in the note converts a rule-assigned category into a permanent "user" one, or locks an uncategorised row against future rules. (2) No UI exposes `ignoreLocks` (0 occurrences in Rules.tsx); API has it (rules.ts:324, :343). (3) Bulk "uncategorise" sets NULL and locks (transactions.ts:445-447). Severity: HIGH. Verdict: KEEP concept, lock only fields the person actually changed.

**C-024 Simple-form rule API** (field/op/value/categoryId) — Available (legacy) — rules.ts:54-85, :242-261. Two storage shapes for one thing (column + JSON); `present()` prefers the column (rules.ts:97-100) which is wrong after the dead-id issue in C-010. MED. Verdict: REMOVE (migrate to JSON-only).

**C-025 Rule CRUD + reference checks** — Available — rules.ts:159-278, assertRefs :113-148. Sound. KEEP.

**C-026 Reorder** — Available — rules.ts:281-300 (renumbers 10,20,…). KEEP, but see C-021.

**C-027 Preview (dry run)** — Available — rules.ts:303-318, rules-service.ts:229. Returns counts and 5 samples only. MED: no list of "also matches these other payees". KEEP.

**C-028 Run one / run all / run history** — Available — rules.ts:321-363; rules-service.ts:291-299. KEEP; MERGE "Apply rules" button (C-029) into "Run all".

**C-029 "Apply rules" (uncategorised only)** — Available — transactions.ts:453-458, Transactions.tsx:110-146. Duplicates C-028 with a different scope. Verdict: MERGE.

**C-030 "Always categorise this payee" (from-payee)** — Available (API only) — rules.ts:366-394. **No caller in the web app** (grep of apps/web/src finds none) so the learning path the product depends on is unreachable from the screens. Creates `contains <whole payee>` with the raw string typed. CRIT (as missing link). Verdict: KEEP, wire to the moment of correction.

**C-031 Legacy engine** (`categorize`, `suggestRules`, `Rule`) — dead code — rules.ts:88-129; used only by core.test.ts:173-190. `suggestRules` (the "learn after N corrections" logic) is never called. LOW. Verdict: REMOVE `categorize`; REVIVE `suggestRules` idea under C-034.

## D. Where categories are assigned (the moments)

**C-032 Import-time assignment** — Available — importing.ts:68-127. See §0. Flaws: (1) **A fresh household imports with 0% categorised** — no default rules, catalogue not consulted (EXEC proves the catalogue can name "Swiggy"→Food delivery, "HP PETROL PUMP"→Petrol, "IRCTC"→Trains, "Star Health premium"→Health insurance; none of that runs on import). (2) Precedence is inconsistent: a hint wins pre-insert (:107-108) but the row is inserted without `locked_attrs` (:121-127) and then `runRules` (:151) can overwrite it with a rule's category, and rewrites `categorized_by='rule'` (rules-service.ts:242). (3) Pre-insert and post-insert evaluations use different facts (C-017). Severity: CRIT. Verdict: KEEP; rebuild as one pipeline (see roadmap).

**C-033 Post-import `runRules` pass** — Available — importing.ts:151. Same engine again for tags/merchants/exclusion; if it throws (C-010) the import is already committed. MED. MERGE with C-032 into a single evaluation.

**C-034 "Learned choices"** — Beta — userPreferences.ts:70-107, 027_user_category_hints.sql.
- Does: stores a fingerprint → category pair, **only** from the optional onboarding screen (`categoryExamples`, Onboarding.tsx:1057-1063). The stored preferences blob deliberately drops the examples (userPreferences.ts:74).
- Flaws: (1) No other code inserts a hint (grep: only userPreferences.ts:93) → correcting a category later teaches nothing; README line "The app remembers your own choices" is true only for suggestion chips (C-036), not for imports. (2) Key is `(user_id, descriptor_hash)` without household (027:8): in a second household the upsert changes `category_id` to a category of the other household while keeping the first household_id → import in household 1 can then insert a transaction pointing at household 2's category (cross-tenant reference; STATIC, needs a two-household user). (3) Brittle key (C-014). Severity: CRIT (product promise), HIGH (2). Verdict: REPLACE with learn-on-correction (C-030 + C-031 logic) keyed by cleaned merchant, household-scoped.

**C-035 Manual single/bulk set** — Available — transactions.ts:431-451 (up to 500 ids, skips transfers, locks, no kind check), Transactions.tsx:104-107. Flaw: after the pick there is no "apply to the N similar rows?" or "always do this?" prompt → every similar row needs a separate pick. HIGH. KEEP; add the follow-up prompt.

**C-036 Suggest: history source** — Available — suggest.ts:33-83. Counts every categorised row for the payee, including ones a rule set, then says "You put X here N times before" (:81) — misleading provenance. Matches `ILIKE %cleanedName%` so a short cleaned name ("Ph", "Wallet", "Dinner") pools unrelated payees. MED. Verdict: MERGE with C-037.

**C-037 Suggest: keyword source** (`suggestFromText`) — Available — categoryCatalogue.ts:512-528. EXEC errors: "Ola Electric scooter" → Taxi & ride hailing; "Zerodha Coin SIP" → Brokerage & demat charges first; "Amazon Prime" → Online marketplace orders (Prime subscription missed); "HDFC Life premium" → only generic "Insurance"; "Reliance Digital", "Google Play" → nothing; "Apollo Hospitals" → Hospital (ok). No amount or sign passed in (`/api/suggest` takes payee+memo only, suggest.ts:12-15), so a credit can be offered an expense category. Severity: MED. MERGE with C-036 into one scored candidate list with a sign filter.

**C-038 Suggestion chips in the form** — Available — TransactionForm.tsx:61-69, :258-276. Shown only when typing a payee and when the transaction has no category (`enabled: … && !initial?.categoryId`). Never shown on the main list where uncategorised rows live (Transactions.tsx:390-403). MED. MERGE into the list row chip.

**C-039 Scan draft category** — Beta — scan.ts:88-112. Rule else history by payee text `LIKE %clean%`. Same flaws as C-036. Verdict: MERGE into the single pipeline.

**C-040 Semantic embeddings** — Beta, off by default — embeddings.ts:53-69, semantic.ts:40-83. Used only for search; not for categorisation; needs an external model. Verdict: REMOVE from the categorisation story (keep for search if wanted).

**C-041 Foreign category import** (Mint/YNAB/Actual) — Available — import-service.ts:295-326, :424-436. Flaws: categories are matched by lower-cased **name only across the whole tree** (catIds keyed by name, :297-306, :312), so "Food:Dining" can attach to an unrelated "Dining" elsewhere; `kind` is decided by the sign of the first row that uses it (:424-426); every imported label becomes `user` + locked (:432-436) so rules can never improve it. MED. Verdict: KEEP, map foreign labels to the canonical tree with a review step.

**C-042 Transfer category** — Available — transactions.ts:391-396 picks the oldest transfer-kind category; marked `user`. LOW. KEEP.

**C-043 Splits as categorisation** — Available — organise.ts:228-266. Rules skip split parents (`NOT t.is_split`, rules-service.ts:141); good. Split parts are not touched by rules at all (no auto-suggest). LOW. KEEP.

## E. Screens

**C-044 Category picker** (`CategorySelect`) — Available — CategorySelect.tsx:20-176. Searchable tree, full path shown, kinds filter, keyword search via `words`. Flaws: renders all matching nodes (up to 282) without virtualisation; no "recently used" or "suggested for this payee" at the top, which is where a person needs it; an empty search shows the whole tree, 282 choices. MED. KEEP; show 3 suggestions first.

**C-045 "Needs a category" filter** — Available — Transactions.tsx:217 (`value: "none"`), API `category=none`. Fine. Verdict: MERGE with C-046 (one "to sort" view).

**C-046 "Needs a category" inline chip** — Available — Transactions.tsx:390-403 (desktop), :441-453 (phone). One-by-one assignment; no suggestions; no batching by payee. HIGH (it is *the* workflow for an un-categorised import). KEEP, redesign as "sort by payee": group the uncategorised rows by cleaned merchant, one pick per group.

**C-047 Dashboard "Needs a category" tile** — Available — Dashboard.tsx:218-224 (count + "Sort them for better reports"). Count only. LOW. MERGE into C-046.

**C-048 Bulk recategorise bar** — Available — Transactions.tsx:246-257, :104-107; up to 500 ids per call (transactions.ts:434). Selection is "rows currently loaded" — "Select all" selects the visible page only (Transactions.tsx:117), not "all 312 matches". MED. KEEP.

**C-049 Edit transaction form category field** — Available — TransactionForm.tsx; locks side-effect in C-023. HIGH.

**C-050 Rule editor** — Available — Rules.tsx:441-910 (condition rows, groups, actions, stop, effective date, name, priority fixed 100 on create :499). 910 lines for something most people want as "payee contains X → category Y". Flaws: no "also matches" in the editor, no overlap warning, no word-boundary toggle, amounts in minor units. MED. Verdict: SIMPLIFY — default view is one sentence with one picker; advanced behind a link.

**C-051 Rule list / order / preview / run** — Available — Rules.tsx:211-330, :399-405. Footer promise "Things you set by hand are never overwritten by a rule" (:326) is true by design but conflicts with C-023(1) because edits count as hand-set. MED. KEEP.

**C-052 Provenance display** — Available — only an sr-only "(set by a rule)" for screen readers (Transactions.tsx:385-387). Sighted users cannot tell a guess from a decision, nor why. HIGH for the "reasonable, logic based" goal. KEEP the data (`categorizedBy`), SHOW it.

**C-053 Import review screen** — Available — Import.tsx has no category reference at all (grep empty): the person maps columns and sees a preview of date/description/amount; categories appear only after commit. HIGH. ADD.

## F. Things that do not exist (found by looking for them)

- No confidence score or "unsure" state; every non-null category looks equally certain.
- No undo for a rule run or a bulk change beyond "Undo import" of whole batches.
- No review queue ("rows a rule or guess categorised that you have not confirmed").
- No merchant dictionary of Indian billers/brands (Swiggy, BESCOM, LIC, Jio…) shipped as data.
- No tax tagging: 80C (PPF/EPF/ELSS/LIC/tuition), 80D (health premium), 80CCD(1B) (NPS), 80E/24(b) (education/home-loan interest vs principal), 80G (donations), HRA, TDS credit.
- No EMI split into interest and principal at categorisation level.
- No business/personal flag per transaction, no capital vs revenue, no GST/ITC marker (Business books exist separately).
- No category merge tool (two categories into one), no "unused categories" clean-up.

## G. Cross-checks that passed (nothing to fix)

- Rules cannot touch splits, hand-set attributes, or run unsafe regex via the engine path (ruleEngine.ts:195-238, rules.ts:43-51 partially).
- Reference checks on rule save (rules.ts:113-148) and household scoping on category writes (categories.ts:171-181).
- Catalogue application is idempotent and non-destructive (category-catalogue-service.ts:17-102).
- Tests exist for payee cleaning (16), catalogue shape/suggestions (5), fingerprint (2), legacy rule engine (5). **No test covers**: import precedence (hint vs rule), `runRules` after category delete, "edit locks category", rule shadowing, multi-household hints.

## H. Ranked flaws (what to fix first)

1. CRIT — Import does not use the catalogue or any default rules; fresh imports are 100% uncategorised (C-032).
2. CRIT — No learning from corrections; the only learning table is fed by an optional onboarding screen; `from-payee` has no UI caller; `suggestRules` is dead (C-030, C-031, C-034, C-035).
3. HIGH — Editing any field of a transaction locks its category as hand-set (C-023/C-049).
4. HIGH — Category delete/move leaves dangling ids in rule JSON → FK failure in the rule pass (C-010) [STATIC, verify with a test first].
5. HIGH — Payee cleaner wrong on ICICI/IMPS/BPAY/ATM/Paytm shapes (EXEC) and not used by any matcher (C-013, C-014).
6. HIGH — Rule shadowing: all rules priority 100, ties by creation time, no specificity or overlap warning (C-021).
7. HIGH — Import review has no category step; provenance invisible (C-052, C-053).
8. MED — Hint/hash precedence bug on import (C-032 #2); cross-household hint row (C-034 #2).
9. MED — Duplicated tree nodes and missing CA/CFA attributes (C-001, §F).
10. MED — Server accepts category kinds that contradict the transaction sign (C-004).

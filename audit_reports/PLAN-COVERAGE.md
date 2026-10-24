# Plan coverage: do phases 0-5 cover the findings?

Source: the five FEATURES-*.md registers vs the roadmap in FEATURE-AUDIT-AND-ROADMAP.md. Read-only; 2026-10-23.
IDs are the registers' own. Where a register's "top findings" text cites a stale ID (money-core: M-048/M-045, M-105/M-106, M-111 for the plan), the table row ID is used.
Severity taken from each register. Where it says "Low-Med" or "Med-High", the higher counts. One count per ID (ranges like I-029..031 count once).

Status key: EXPLICIT = a phase names the fix. IMPLICIT = fixed only as a side effect of a named item or the same root cause, phase text does not say so. ACCEPTED = register verdict is keep, no fix proposed. ORPHAN = no phase fixes it.

## Counts

| Severity | Total | Explicit | Implicit | Accepted | Orphan |
|---|---|---|---|---|---|
| Critical | 8 | 7 | 1 | 0 | 0 |
| High | 72 | 35 | 7 | 0 | 30 |
| Medium | 149 | 24 | 22 | 10 | 93 |
| **All** | **229** | **66** | **30** | **10** | **123** |

Covered = 96 of 229. By register (C/H/M total, explicit+implicit, orphan): categorisation 32 (16, 16); import 33 (13, 17) + 3 structural; insights 45 (26, 18); money-core 64 (20, 41); platform 55 (21, 31).

The 123 orphans collapse to about 29 work items (section "Orphan work items"). No Critical is orphaned; 30 High are.

## Matrix (every Critical / High / Medium ID)

### Categorisation (C)
| Phase | IDs |
|---|---|
| P2 explicit | C-030 C-032 C-034 (Crit); C-010 C-013 C-014 C-021 C-023 C-035 C-049 C-052 (High); C-004 (Med) |
| P2 implicit | C-046 C-053 (High: worklist by payee; import review category step, needs P1 review component first); C-033 C-051 (Med: same item as C-032 / C-023) |
| ORPHAN | C-001 C-020 (High); C-002 C-012 C-015 C-016 C-019 C-024 C-027 C-036 C-037 C-038 C-041 C-044 C-048 C-050 (Med) |

### Import (I)
| Phase | IDs |
|---|---|
| P1 explicit | I-008 I-028 I-033 (Crit); I-009 I-015 I-024 I-026 (High); I-016 (Med); structural I-056 I-057 I-058 |
| P0 explicit | I-059 (tests) |
| P1 implicit | I-050 (Crit: only if the scan path is routed through the new gate, not stated); I-001 I-002 I-014 I-035 (Med) |
| ACCEPTED | I-007 I-044 I-045 |
| ORPHAN | I-004 I-005 I-006 I-010 I-013 I-019 I-020 I-021 I-022 I-023 I-041 (High); I-017 I-027 I-029..031 I-034 I-036..038 I-049 (Med) |

### Insights (N)
| Phase | IDs |
|---|---|
| P3 explicit | N-018 (Crit); N-001 N-004 N-006 N-014 N-021 N-029 N-032 N-034 N-104 N-111 (High) |
| P5 explicit | N-011 N-036 N-060 (Med: four views of "due") |
| P3 implicit | N-017 N-019 N-051 (High); N-003 N-005 N-007 N-009 N-012 N-013 N-015 N-038 N-071 (Med, via "collapse 14 to 6") |
| ACCEPTED | N-030 |
| ORPHAN | N-008 N-023 N-045 N-076 (High); N-022 N-024 N-025 N-027 N-031 N-037 N-042 N-050 N-052 N-074 N-080 N-082 N-092 N-101 (Med) |

### Money core (M)
| Phase | IDs |
|---|---|
| P4 explicit | M-001 M-008 M-041 M-044 M-061 M-109 M-141 M-142 (High) |
| P5 explicit | M-060 M-066 M-072 M-073 M-075 M-083 (Med: goals/pots/sinking merge, property into accounts) |
| P4 implicit | M-067 (High: pace needs contributions-based measure, not named); M-105x M-110 M-143 M-145 (Med: via the CA review and the plan rework) |
| P3 implicit | M-131 (High: plan income basis = same fix as salary detection N-021, plan not named) |
| ACCEPTED | M-050 M-101 M-111 |
| ORPHAN | M-004 M-088 M-106 M-107 M-135 M-136 (High); M-006 M-007 M-011 M-020 M-021 M-022 M-024 M-030 M-052 M-053 M-055 M-063 M-076 M-080 M-081 M-089 M-100 M-102 M-104 M-113 M-114 M-120 M-121 M-132 M-134 M-137 M-139 M-140 M-144 M-147 M-148 M-150 M-153 M-158 M-170 (Med) |

### Platform (P)
| Phase | IDs |
|---|---|
| P0 explicit | P-108 (High); P-053 P-114 (Med) |
| P0 implicit | P-055 P-165 (Med: erase covers backup copies; P-165 is the same item as P-053) |
| P1 explicit | P-112 (Med) |
| P3 explicit | P-131 (Med, via N-034/N-018) |
| P4 explicit | P-147 (High) |
| P4 implicit | P-145 (Med: historical rates) |
| P5 explicit | P-005 P-050 P-168 (High); P-009 P-037(lease only) P-123 P-132 P-136 P-137 P-138 P-142 P-164 (Med) |
| ACCEPTED | P-036 P-060 P-085 |
| ORPHAN | P-025 P-082 P-083 P-084 P-120 P-144 P-167 (High); P-004 P-006 P-015 P-023 P-032 P-033 P-034 P-038 P-039 P-051 P-052 P-080 P-091 P-092 P-100 P-103 P-110 P-111 P-143 P-148 P-149 P-160 P-163 P-166 (Med) |

Note P-111 (bank brand marks, verdict CUT) is superseded: logos were added this session (docs/third-party/BANK-LOGOS.md). Treat as a legal-review item, not a cut. P-167: P5 covers binding the licence to a person; the untested dialog is not covered anywhere and blocks shipping.

## Orphan work items (size S = days, M = ~2 weeks, L = month+)

| # | Work item | IDs | Kind | Size |
|---|---|---|---|---|
| O1 | Dedupe the 282-node category tree and build a category merge tool (none exists) | C-001 | data + tool | M |
| O2 | Rule-engine hygiene: one storage shape, whole-word default, drop regex, minor-unit entry, "also matches" preview, simpler editor, `set_kind` for investment_contribution | C-015 C-016 C-019 C-020 C-024 C-027 C-050 | code/UI | M (C-024, C-020 are M, rest S) |
| O3 | One scored candidate pipeline for suggest / import / scan / form chip, with sign filter and exact-payee match | C-002 C-012 C-036 C-037 C-038 C-044 I-049 P-039 | code | M |
| O4 | Key imported categories by full path, kind from file not first row | I-023 C-041 | code | M |
| O5 | "Sort by payee, ranked by rupees" worklist, bulk select-all-matches, date-bounded count | C-048 N-008 N-045 | UI/code | M |
| O6 | File-reading gaps: first sheet only, silent 20k cap, password PDF, silent day/month swap, blank-date rows with amounts vanishing, multi-file account, 8-page OCR cap | I-004 I-005 I-006 I-010 I-013 I-017 P-034 | code | S each, M together (I-010, I-013 are silent corruption: do first) |
| O7 | Duplicate model: looser key, wider window, tombstones on remove, pending-match similarity, merge with insight duplicate | I-019 I-020 I-021 I-022 N-071 | code | M-L |
| O8 | Transfer pairing: do not exclude from spend until confirmed; mirror leg edits; transfer fee/FX; kind consolidation | I-041 M-021 M-024 M-030 | code | M |
| O9 | Format decisions: cut or hide QIF, Mint/YNAB/Actual, settings CSVs; trades CSV cash double count | I-027 I-029..031 I-036..038 I-034 M-102 | decision + code | S decision, M trades |
| O10 | One definition of income, kept and spent; completed months only on charts and captions | N-023 N-022 N-042 N-050 N-080 | code | M (foundation for P3 and plan) |
| O11 | Indian statutory calendar as a small rules table | N-076 | content + code | M (needs CA) |
| O12 | Insight/home defects: SIP and principal/interest classification, FX count/sum mismatch, outlier suggestion, projected balance, donut roll-up, reminder drift, thresholds as settings, auto-confirm tolerance, FY/tax summary | N-024 N-025 N-027 N-031 N-037 N-052 N-074 N-082 N-092 N-101 | code | S each; N-082 L |
| O13 | Plan content: need-based life/health cover, essentials in emergency fund, single loan threshold, will check, dated goals, step order, FI framing, rebalance cost | M-132 M-134 M-135 M-136 M-137 M-140 M-144 M-147 M-148 | code | M (cover) / S (rest) |
| O14 | Plan templates and legal review: cut 3-4 templates, counsel review of allocation and behaviour profiling | M-139 M-150 M-153 M-158 P-148 | decision + counsel | S |
| O15 | Account integrity: opening-balance sign by kind and balance view respects `opening_date`; define investment opening; valuation merge; unused card facts; manual-entry duplicate guard | M-004 M-006 M-007 M-011 M-020 | code | M (M-004), S rest |
| O16 | Delete safety: undo for transaction delete, soft-delete documents | M-022 P-033 | code | M |
| O17 | Loan features: tenure-vs-EMI on rate change, planned vs actual reconcile, prepayment simulator | M-052 M-053 M-055 | code | M each |
| O18 | Net worth completeness: money owed in net worth, history, liquid vs locked, scheme-based asset class, ISIN | M-076 M-080 M-081 M-100 | code | M-L |
| O19 | Price age everywhere, `source='trade'` kept, manual-rate staleness; live prices later | M-088(dup) M-089 M-106 M-107 M-113 M-114 P-144 | code | M (age), L (live) |
| O20 | Merges missing from the roadmap's list: Holdings into Investments, tags into categories, command palette into search, six exports into one, two backup concepts, onboarding to 3 steps | M-088 P-143 P-149 P-052 P-110 | UI/code | M-L |
| O21 | Average cost vs FIFO; policy totals by kind | M-104 M-120 M-121 M-063 | code | S |
| O22 | GST/business books: credit and debit notes, derived place of supply, per-rate rounding, eligibility of input credit, GSTIN validation | P-082 P-083 P-084 P-080 | code + CA | L (notes), M (rest); banner now is S |
| O23 | OS notifications for due bills | P-120 | code | M |
| O24 | Privacy and trust: private accounts vs owner export, medical docs visibility, identity numbers opt-in, encryption wording | P-025 P-032 P-023 P-015 | code + wording | S-M |
| O25 | Backup integrity before automatic backup: list skipped files | P-051 | code | S |
| O26 | Desktop auth decision: lockout and password on a single-user PC | P-004 P-006 | decision + code | S-M |
| O27 | Release safety: test licence/integrity dialogs on a release build; code signing certificate; state the check is a deterrent | P-167 P-166 P-160 | test + purchase | S test, L cert |
| O28 | UX trims: simple mode default, hide 33 knobs, board cut or fix frozen amounts, remember "Later" and add "what's new" | P-100 M-170 P-103 P-091 P-092 P-163 | UI | S-M |
| O29 | Brand logos legal check | P-111 | counsel | S |

## 1. Merge or cut BEFORE fixing (otherwise fixes are redone)

- Goals, pots, sinking funds, pending items (M-060/066/072/073/075, P-136..138): P4 fixes goal earmarking and pace (M-061, M-067), P5 merges the three models. Merge first, then fix once. Also settles the three "months to save" formulas.
- Two import screens, two commit pipelines, four amount parsers (I-056/057/058, P-112): P1 fixes sign, balance gate, row review and undo inside both. Merge first. The opening-balance derivation added this session lives only in Onboarding.tsx; port it into the shared component.
- Cut decisions before parser work: scan-a-statement route (I-050, P-038), QIF (I-027), Mint/YNAB/Actual (I-029..031), settings CSVs vs backup (I-036..038). Building row review and a reconciliation gate for formats about to be removed is waste.
- Rule storage: remove the legacy column shape (C-024) and dead code (C-031) before fixing delete cascade (C-010) and shadowing (C-021); otherwise two shapes are repaired. Drop regex (C-019) and effective date (C-022) before hardening them.
- Category tree dedupe (C-001) before the merchant dictionary and import-catalogue mapping in P2. Needs a merge tool first (register section F: none exists), and existing households (the family's own data) must migrate.
- Insights: one definition each for income/kept/spent (N-021/N-023/N-022), one overdue query (N-011/N-036/N-044/N-060), one duplicate concept (N-004/N-071/I-020), one baseline (N-019), one dismiss store (N-017), then collapse 14 to 6, then fix individual insights. Fixing N-001/N-005/N-009/N-012/N-013 first is rework, and N-005's direction bug must be rebuilt inside the merged subscription card.
- Overdue and alert surfaces merged (P-123) before Windows toasts (P-120).
- Backup concepts merged (P-052) and skipped files listed (P-051) before automatic backup (P-050).
- Plan templates cut (M-153..156) before the projection and tax changes (M-141/142, P-147): each template reuses the projection and its guardrails.
- Holdings/Investments/Properties/Accounts merges (M-088, P-143, M-083, P-132/142) before price-age (M-107) and net-worth work (M-080).

## 2. Hard dependencies (A before B)

- Balance view must honour `opening_date` (M-004) before the OFX fix (I-028, same root cause: view sums all transactions), the opening-balance rule in path B (I-035) and any import-contract opening balance.
- P1 import contract (period, opening, closing, per-row balances) before the P3 data-quality gate (N-018 needs import freshness) and before M-008 shows an unexplained difference.
- N-018 also needs uncategorised share (P2, C-032) and FX gaps (M-044, P4). P4 comes after P3: pull the "N transactions not counted" warning (S) into P3.
- Payee reader (C-013) then fingerprint on cleaned merchant (C-014) then learn-on-correction (C-034) then apply-to-similar (C-035) then payee-grouped worklist (C-046, O5).
- Lock only changed fields (C-023/C-049) before learning is useful; otherwise a correction locks the whole row and later rules cannot help.
- Rule `set_kind` / SIP classification (C-020, N-024) before saving rate (N-006) and Left to Spend (N-034) are trusted.
- Single income definition (N-021) before plan income basis (M-131) and plan return rework (P4).
- Dismiss/feedback store (N-017) before dismiss on duplicate charges (N-004), price change (N-005), subscriptions (N-012).
- Licence/integrity dialogs tested on a release build (P-167) before any further build is given to anyone. Signing-key password and split (P-168) change the embedded public key: installed copies need a bridging release signed by the old key, so do this before the installed base grows, not in P5.
- Fixed desktop port (P-108) before judging passkeys (P-009) and half-finished setup (P-114).

## 3. Same root cause, one work item

- Payee identity: C-013, C-014, C-036, C-037, C-038, C-039, I-049, P-039, C-002, C-012.
- No feedback loop: C-030, C-031, C-034, C-035, C-046, C-023, C-049, C-051.
- Import has no contract or reconciliation: I-015, I-014, I-035, I-026, I-016, I-033(5), I-050, I-028, M-008, M-004, N-018.
- Category created by name: I-023, C-041.
- Four definitions of income/kept/spent: N-021, N-022, N-023, N-042, N-050, N-051, N-080, M-131, and the plan basis.
- "SIP or EMI is spending": C-020, N-024, N-025, N-006(4), M-024, I-041.
- Foreign-currency lines silently dropped: M-044, M-041, N-027, P-145 (also N-007, N-011, N-012 omit foreign amounts).
- Four views of one fact: overdue/due (N-011, N-036, N-044, N-060, P-123); goal-like objects (M-060/066/072/073/075, N-013, N-040, N-064, N-069, P-136..138); property (M-083, M-012, P-132, P-142); holdings (M-088, P-143).
- Silent truncation: I-004 (first sheet), I-005 (20k), I-013 (blank-date rows), P-034 (8 pages), P-051 (skipped files).
- Hand-typed prices go stale: M-089, M-106, M-107, M-113, M-114, P-144.
- Errors plugged or hidden instead of shown: M-008, M-044, I-020 (duplicates stay in the books), I-041.
- Plan assumes the target mix and ignores tax: M-141, M-142, M-143, M-145, P-147.
- Origin-keyed browser storage: P-108, P-114 (and P-009).
- Signing/licence: P-166, P-167, P-168, P-160.

## 4. Treated as fact by a phase, but the register says unverified

- C-010 (dead category id in rule JSON breaks the post-import rule pass): register says STATIC, verify with a test first. P2 treats it as fact; P0's test list omits it.
- I-008 Dr/Cr layout and I-009 card sign: Kotak/Axis-style layout is assumed, not tested; header regex mismatch also unverified. P0/P1 list "Dr/Cr" and "card sign" as proven. Real statements needed.
- I-028 OFX double count: derived from the SQL, not run. P0 and P1 call it a bug.
- I-004 date shift, I-013 merged date cells, I-041 speed on desktop: unverified.
- C-019 regex hang, C-034 cross-household hint (needs a two-household user): unverified.
- N-005(3) FX price-change noise, N-006(4) how kind is set for SIPs, N-024, N-033 default, N-082 FY default, N-111 category matching: unverified. None of the insights logic was executed.
- M-044 other screens may or may not warn; M-007 not traced end to end; plan-route and XIRR lines marked `~`.
- Tax/cover statements are the auditor's own knowledge: M-052 (lender), M-105x/M-109/M-110 (CA), M-135/M-136 (CFA opinion), M-139/M-158 (counsel). P4 correctly gates capital gains on CA review but does not gate the others.
- P-108 (preferences reset each launch): the random port is confirmed, the reset is not. Cookies are not port-scoped; browser storage is. Needs one test.
- P-009 passkeys on desktop, P-023 "no feature uses identity numbers", P-037 lease/payslip unused, P-111 (does bank choice change behaviour), P-050 memory use, P-166 launch cost: unverified.
- P-167 licence dialogs inside `setup()`: untested; P5 treats the gate as working.
- Not read by the import audit: bill/payslip/policy/lease readers, OCR engine, DuplicateReview.tsx (I-048 unknown). Money-core did not walk exports N-084..086.

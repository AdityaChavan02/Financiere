# Platform, trust and long-tail feature register (P-001 onward)

Scope: every web nav destination, every API route group, and the desktop shell, except categorisation, import and insights (other audits). Read from code at C:\Users\Aditya\Desktop\Financiere on 2026-10-23. "Unverified" means I did not run it.

Severity: H = can lose/leak data, mislead money figures, or break trust. M = real defect or adoption blocker. L = polish. Status is the README's: A = available, B = beta, N = not in README (infrastructure).

Evidence lines are `file:line` relative to the repo. Verdict column: KEEP, MERGE (into what), CUT.

---

## 1. Sign-in, accounts and security

| ID | St | Atomic feature | What it does (evidence) | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-001 | A | First-run registration | Creates household, owner, default categories, consent rows (apps/api/src/routes/auth.ts:58-108) | Password minimum is 12 chars here and on reset; a family member typing an old-style 8-char password is refused. Asking for a "household name" before showing any value is friction. | L | KEEP |
| P-002 | A | Registration modes first/open/closed | config.ts:18; auth.ts:63-77 | Desktop forces `first`; the `open` mode is the hosted product, which does not exist. Dead surface on the Windows product. | L | KEEP (server only) |
| P-003 | A | Email + password sign-in | argon2id, dummy hash for unknown emails (security.ts:15-36; auth.ts:129-143) | None found in the code. Good. | - | KEEP |
| P-004 | A | Per-account lockout | 10 failures / 15 min counted from audit_events (auth.ts:116-128, config.ts:40-41) | Lockout is itself a denial-of-service on the owner: anyone who knows the email can lock the only account for 15 minutes, repeatedly. Fine on a hostile network, wrong default for a single-user desktop where nobody else can reach it. | M | MERGE: disable on desktop |
| P-005 | A | Forgotten password (owner) | No self-service path. Reset links exist only for other members and only an owner/admin can issue them (members.ts:129-147; auth.ts:251-280). The owner "resets their own password from their settings", which needs the password. | **A sole owner who forgets the password is locked out for good; the only way back is a sealed backup restore into a fresh install.** On the Windows app this is the single most likely cause of a lost-data call. | H | KEEP + fix (recovery key shown at setup, or reset via the data folder) |
| P-006 | A | Sign-in on a single-user desktop | Windows engine still requires login and cookie sessions (engine/main.ts config, COOKIE_SECURE false) | A local-only app that asks for a password on every cold start, with 30-day sessions, is both friction and false assurance: anyone with the unlocked PC has the data anyway. Decision needed: device-unlock vs app password. | M | MERGE (offer "no password, rely on Windows login" with an explicit warning) |
| P-007 | A | Authenticator-app second step (TOTP) | security.ts:97-164; second-factor.ts:33-62; replay protection by step | Secret decrypted per check (fine). 5 attempts per challenge (auth.ts:173). No flaw; but a non-expert will not set this up (adoption). | L | KEEP (hide under Advanced) |
| P-008 | A | Recovery codes | 8 codes, hashed, single use (second-factor.ts:14-27) | Shown once; no print/save helper (unverified in UI). | L | MERGE into P-007 |
| P-009 | A | Passkeys | routes/passkeys.ts:1-236 | Needs a stable domain name (config.ts:56). On `http://127.0.0.1:<random port>` (desktop) WebAuthn RP-ID is `127.0.0.1` and the port changes each start (engine/main.ts uses port 0). **Unverified whether registration works at all on desktop; if it does, credentials may not survive a restart.** | M | CUT on desktop |
| P-010 | A | Single sign-on (OIDC) | routes/sso.ts | Needs PUBLIC_URL and an IdP; cannot apply to a laptop install. | L | CUT on desktop |
| P-011 | A | API keys (read/write) | security.ts:233-282; app.ts:211-228 | Useful only for a hosted/server install. `fnc_` keys never expire by default (expiresInDays default null). On desktop the API listens on loopback only, so nobody can use them. | L | CUT on desktop |
| P-012 | A | Signed-in devices list + revoke | security.ts:183-231 | Stores IP/user-agent. Meaningless on desktop. | L | CUT on desktop |
| P-013 | A | Change password | security.ts:66-94 | Signs out other devices (good). | - | KEEP |
| P-014 | A | CSRF header + read-only key guard | app.ts:243-265 | Sound. | - | KEEP |
| P-015 | A | Field encryption (AES-256-GCM, context-bound) | security.ts:51-98 | Key lives in `secrets.json` next to the database on desktop (engine/main.ts:34-42). Anyone who can copy the data folder gets both; the encryption protects against a stolen database file only if the key is kept elsewhere. It is not protection against theft of the PC. | M | KEEP, state limits honestly in the privacy text |
| P-016 | A | Audit log of changes | audit.ts; written from most routes | No viewer screen found in nav (unverified). If nothing shows it, it is a cost with no user value. | L | KEEP or surface in Settings |

## 2. Family, people, sharing

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-020 | A | Household members and roles | owner/admin/member/viewer (members.ts:15, 99-126) | Four roles for a typical 2-5 person family is more than anyone needs; "viewer" semantics for documents are undefined for unattached docs (see P-032). | L | MERGE to owner/member/viewer |
| P-021 | A | Invite by link (no email) | members.ts:42-74 | Owner must hand a link by chat; link in clear text in a message. Honest, no mail server needed. | L | KEEP |
| P-022 | A | Family tree (people, relationships) | people.ts:1-60; 18 relationship values | "Family and business" nav group mixes a family tree, properties, policies, documents and business books under one heading. | L | KEEP |
| P-023 | A | Identity details sealed (PAN, Aadhaar last 4, passport, licence, phone, address, other ids) | people.ts:39-67, 140-141, 272-273 | Collecting PAN/passport/licence numbers is the most psychologically sensitive thing the app does and **no feature in the product uses them** (documents are filed, not read; identity docs are never read for numbers: understand.ts:42,82-84). Storing without a use is liability, not value. Aadhaar last 4 only is the right limit. | M | CUT or make opt-in "vault" |
| P-024 | A | Who may see a person's details | owner/admin, the person, a parent (people-access.ts:21-31) | Rule is by parent link; a spouse cannot see a spouse's details unless admin. Matches the written owner rule; surprising to couples (unverified in testing). | L | KEEP |
| P-025 | A | Private accounts + shares (see/change) | sharing.ts:1-114 | The promise "owners and admins get no special access" (sharing.ts:4) is **false for the owner**: owner-only full backup includes private accounts (backup.ts:26-27, backup-service.ts TABLES) and backup.json (export.ts:145-147). The owner can read a spouse's "private" account by exporting. | H | KEEP + fix the wording or exclude private accounts from the owner's export |
| P-026 | A | Link a person to a login ("sync logins") | people.ts routes `/sync-logins` | Hidden mechanic that gates P-024; error-prone for non-experts (unverified UX). | L | MERGE into invite flow |

## 3. Documents and scanning

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-030 | A | Upload and encrypt a document | magic-number type check, AES per file bound to id (documents.ts:33-61, 160-255) | Whole file buffered and encrypted in memory (up to MAX_UPLOAD_MB 25). Zip check accepts any zip whose first 4 KB mentions `xl/` or `word/` (documents.ts:51-58). Bypasses the `BlobStore` abstraction (documents.ts:225-228 vs storage.ts:1-5). | L | KEEP |
| P-031 | A | Document types, expiry date | 9 types (documents.ts:21-31) | Expiry feeds Alerts (notifications.ts:248-251): useful. | - | KEEP |
| P-032 | A | Who sees an unattached document | `person_id` null and not `identity` => every household member including viewers (documents.ts:98-101,147-151) | Unattached `medical`, `tax`, `insurance` documents are visible to the whole household. Medical records are the most sensitive class after identity. | M | KEEP + treat `medical` like `identity` |
| P-033 | A | Download / rename / retype / delete document | documents.ts:257-313 | Delete is immediate and permanent: row removed, then file (documents.ts:309-310). No trash, no confirm in the API (UI confirm unverified). A tax document deleted by mistake is gone. | M | KEEP + soft delete |
| P-034 | B | Scan: read photo or PDF on device | Worker OCR; PDF text read exactly, scanned pages rendered then OCR; tries 90/270/180 rotation when unsure (apps/web/src/lib/ocr/read.ts:61-86,88-164) | **Silent 8-page cap** (read.ts:9,96): a 12-page statement is read as 8 pages with no warning. | M | KEEP + warn |
| P-035 | B | Scan: classify kind | classify.ts (231 lines), forceKind from the person (understand.ts:55-65) | Wrong kind produces a wrong extractor; user can correct (good). | L | KEEP |
| P-036 | B | Scan: receipt/invoice extraction with arithmetic tally | receipt.ts:90-376; tally 272-316 | Strong design: the total is chosen to agree with items/tax and a mismatch is shown. Confidence numbers are hand-set constants (0.7, 0.8, 0.95) not measured; "Less sure about" uses them (understand.ts:74-77). Real phone-photo accuracy is unmeasured (project memory). Merchant = first plausible top line (receipt.ts:65-79): often a brand tagline or address. | M | KEEP |
| P-037 | B | Scan: bill / policy / lease / payslip extractors | bill.ts, policy.ts, lease.ts, payslip.ts | Four more extractors, each a regex family, each a maintenance cost; lease and payslip have no downstream feature that uses what they read (unverified). | M | CUT lease; MERGE payslip into income entry |
| P-038 | B | Scan: statement via photo | understand.ts:37-40 | Photographed statements are the least reliable input of all and feed money rows; the warning only fires on zero rows (understand.ts:78-81). | M | CUT (steer to PDF/CSV import) |
| P-039 | B | Scan: suggest account/category/duplicate | scan.ts:41-204 | Category-by-history uses `lower(payee) LIKE %key%` with key >= 3 chars (scan.ts:103-114): "ola" matches "Coca Cola". Category from rules first (good). Account ranking weights are guesses (scan.ts:61-74). | M | KEEP + exact/normalised payee match |
| P-040 | B | Attach receipt to an existing payment | scan.ts:130-172 duplicate window = import window + 3 days | Good: avoids double counting. | - | KEEP |

## 4. Backup, restore, export, privacy

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-050 | A | Sealed backup with passphrase | scrypt N=2^15 + AES-GCM, one file (backup-service.ts:152-167; backup.ts:22-52) | Entirely manual. Nothing reminds the person. For a family's only copy of their finances this is the largest data-loss risk after P-005. Built whole in memory, files base64 (backup-service.ts:238): large document sets may exhaust the Node process (unverified; capped at 400 MB, backup-service limit in backup.ts:38). | H | KEEP + automatic scheduled copy and a "last backed up" nudge |
| P-051 | A | Backup silently skips unreadable files | `catch` swallows non-HTTP errors (backup-service.ts:239-241,260-) | A missing/corrupt document file is dropped; the backup reports success. Restore later lacks the file. | M | fix: list skipped files |
| P-052 | A | Restore into a fresh install | refuses when any user exists (backup.ts:59-66) | Correct protection, but an existing install that was damaged cannot be repaired by restore; the person must reinstall. The desktop "pre-migration copies" (engine/main.ts backupBeforeMigrating) are a separate, undocumented-to-the-user mechanism. | M | MERGE the two backups into one concept |
| P-053 | A | Pre-migration database copy (desktop) | engine/main.ts backupBeforeMigrating: last 5 folder copies in `%APPDATA%\Financiere\backups` | Whole database copy on every update. **Not removed by "erase household"** (privacy.ts erase covers DB rows + blobs only), so deleted data persists in these copies. Copies sit beside `secrets.json`, so they are decryptable. | M | KEEP + include in erase |
| P-054 | A | CSV/Excel/QIF/JSON exports | export.ts, backup.ts:103-356 | `safeCell` formula protection present (export.ts:14-16) - good. QIF export omits investment/property accounts by design (backup.ts:315). | L | MERGE the six CSVs into one "Export" page |
| P-055 | A | Erase household | owner + password + typed name, receipt (privacy.ts) | Strong. Does not cover desktop backup folders (P-053), nor Windows Recent files / OCR caches (unverified). Uninstall keeps the data folder by design (README:53) - a person who "uninstalls to delete" keeps everything. | M | KEEP + say so at uninstall |
| P-056 | A | Consent records (terms, privacy, assistant_model) | privacy.ts consent | On a single-user local install the "terms/privacy" consent is theatre but harmless; the assistant_model consent is real. | L | KEEP assistant_model only on desktop |

## 5. Assistant (Warren), actions, memory, search

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-060 | B | Built-in answers without a language model | local-intent.ts (368 lines) "a few dozen phrasings" | Anything off-script gets a list of what it can answer (local-intent.ts:7-9). Honest. Phrase coverage is hand-written and will feel brittle. | M | KEEP |
| P-061 | B | Optional language model (OpenAI-compatible endpoint) | agent.ts; llm.ts; config.ts:44-47 | Needs a server URL; not a fit for a family on a laptop. The privacy text lists exactly what is sent (privacy.ts:36-45) - good. Streaming/cost meter missing (README). | L | KEEP behind Advanced |
| P-062 | B | Propose-then-confirm for changes | executor.ts:1-12; risk classes in catalog.ts | Structurally safe: agent writes only become proposals (agent.ts:1-9). 62 registered actions (catalog.ts). High-risk transaction.delete is gated. | - | KEEP |
| P-063 | B | Loop cap | MAX_STEPS = 6 (agent.ts:19) | Fine. | - | KEEP |
| P-064 | B | Assistant memories | explicit memories, keyword overlap ranking, top 6 (assistant-memory.ts:20-37) | Keyword overlap on 3+ letter words; no stemming for Hindi/Marathi names. Memories are encrypted (content_cipher). | L | KEEP |
| P-065 | B | Meaning-based search (embeddings) | semantic.ts; embeddings.ts | Needs an embedding model server; off in every default install. | L | CUT on desktop |
| P-066 | A | Global search (Ctrl K) | notifications.ts:621-; GlobalSearch.tsx (313 lines) | Query min 2 chars (notifications.ts:624). Searches 8 entity types in parallel. Search routes live in the notifications file - organisation smell only. | L | KEEP |
| P-067 | A | Command palette | CommandPalette.tsx (121 lines) | Overlaps global search (P-066); two overlays doing a similar job. | L | MERGE into P-066 |
| P-068 | A | Help centre | HelpCenter.tsx (376 lines) | Not read in depth. | ? | KEEP |
| P-069 | A | Keyboard shortcuts, editable | lib/shortcuts.ts; Settings.tsx:509-528 | Rebindable shortcuts for a finance app is rarely used; stored in browser storage only (shortcuts.ts:23). | L | MERGE: fixed set, no editor |
| P-070 | B | Assistant tone gentle/balanced/direct | userPreferences.ts:17,48; agent.ts:127; Onboarding.tsx:1141 | Used by the assistant (agent.ts:127). Whether it also changes insight wording is not evident: the insights code sorts by `tone` (insights-service.ts:495) which is severity, a different meaning of the same word. | L | KEEP |

## 6. Business books and GST (beta)

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-080 | B | Businesses (GSTIN, PAN, state) | books.ts:21,45,189 | GSTIN stored as free text, up to 15 chars; checksum not validated in the lines read (books.ts:21,45; unverified for a validator in the zod at 21). | M | KEEP + validate |
| P-081 | B | Chart of accounts and ledger | books/ledger.ts: balanced entries enforced in DB (ledger.ts:1-6), gapless counters (ledger.ts:28-41) | Strong core. Standard chart with a TDS payable account (ledger.ts:137) but no TDS workflow. | L | KEEP |
| P-082 | B | Sales invoice and purchase bill | books.ts:55-59, 420-507; numbers INV-0001 / BILL-0001 (books.ts:454) | **Only `sale` and `purchase`** (books.ts:55,320): no credit note, no debit note. A sales return can only be a void (books.ts:548), which is not how GST returns work. | H | KEEP + add credit/debit notes |
| P-083 | B | GST line: rate, HSN, CGST/SGST/IGST split | core/invoicing.ts:46-84 | `interstate` is a manual checkbox (books.ts:59,431) although the business and party each carry a state code (books.ts:126,310): place of supply is not derived. Tax rounded per line then split in half (invoicing.ts:60,67-80): an odd paisa goes to SGST so CGST != SGST, and GST law prints tax per rate. HSN optional (invoicing.ts:13). No reverse charge, no cess, no TCS/TDS. | H | KEEP + derive place of supply, round per rate |
| P-084 | B | GST summary report | books.ts:977-1033 | Net payable = output - input with **all** purchase tax counted as eligible credit (books.ts:996-1020). Blocked credits (s.17(5)), RCM, credit notes and B2B/B2C split are absent. A person who files from this number can under- or over-pay. It is labelled "review by an accountant"; the screen should carry that sentence. | H | KEEP + banner, then a real GSTR-1/3B shape |
| P-085 | B | Trial balance, P&L, balance sheet, receivables, ledger | books.ts reports routes | Accrual only; no cash-basis view; no financial-year close beyond period locks (books.ts:5). | M | KEEP |
| P-086 | B | Void a document, close the books, manual journal | books.ts:5,548 | Owner/admin only (good). | - | KEEP |
| P-087 | B | Parties (customers/suppliers) | books.ts:286-311 | Party GSTIN not validated in what I read. | L | KEEP |

## 7. Board (whiteboard)

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-090 | B | Boards CRUD with optimistic version check | boards.ts:7,133-140 (409 on stale save) | Good. One editor at a time (README). | - | KEEP |
| P-091 | B | Sticky note, text, shape (step/decision/start-end), connectors | Board.tsx:402-445 | A generic diagramming tool inside a finance app. Nothing here is finance. | M | CUT or MERGE into notes |
| P-092 | B | "From your data" cards | Board.tsx:599-660, EntityNodeView 201-229 | Card stores a **frozen amount** at insert time (Board.tsx:639-641; rendered 216-218) while the README says "next to live figures". A number that silently goes stale next to live ones is worse than no number. | M | fix or CUT |
| P-093 | B | Sticky -> reminder | Board.tsx:434 | Cute; duplicates Reminders (P-124). | L | MERGE |

## 8. Settings and personalisation

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-100 | A | Household rules (33 tunable thresholds) | components/settings/HouseholdRules.tsx; core/settings.ts | Thirty-three numeric knobs ("Allow a converted transfer to differ by", "Mention a new payee at") exposed to a non-expert. Violates deep-inside/simple-outside; defaults must be right and the page hidden. | M | MERGE into "Advanced" |
| P-101 | A | Time zone, number/date style, financial year start | HouseholdRules.tsx:33-46 | Needed. | - | KEEP |
| P-102 | A | 13 colour themes, light/dark/system | lib/themes.ts (13 ids), AA contrast test (themes.ts:7) | Thirteen themes is polish with a real test cost; two (light/dark) serve the need. | L | CUT 11 |
| P-103 | A | Simple mode | lib/simple-mode.tsx; nav `advanced` flags (nav.ts) | Hides Investments, Holdings, Business books, Rules, Tags & merchants. Stored per browser (`financer.simpleMode`), not per person. Should be the default for new users. | M | KEEP, default on |
| P-104 | A | Customise dashboard | home/CustomiseDashboard.tsx; 20 blocks (dashboard-layout.ts) | 20 blocks incl. 5 KPI tiles; choice paralysis. | L | MERGE: fixed good default |
| P-105 | A | "Your words" (name of a goal pot) | Settings.tsx:105-135 | Cosmetic. | L | CUT |
| P-106 | A | Assistant name | userPreferences; Assistant.tsx:246 | Cosmetic. | L | KEEP |
| P-107 | A | Phone layout, bottom nav, a11y skip link, focus on navigation | AppShell.tsx:161-162,210,264,528-568 | Desktop app has no phone; the phone layout is for the server product. | L | KEEP |
| P-108 | N | Browser storage of preferences | persist.ts, shortcuts.ts, simple-mode.tsx | Per-browser prefs differ from the server-stored ones; a new random port each start (engine main.ts port 0) means **a different origin each launch, so localStorage is empty each time**. Simple mode, shortcuts, saved screens reset on every desktop start (unverified, needs a test). | H | fix: fixed port or store server-side |

## 9. Onboarding

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-110 | B | 7-step guided setup | Onboarding.tsx:63-71 (1,386 lines) | Seven steps before any value; asks for banks (sensitive), then a statement file, then categories. Each step skippable (Onboarding.tsx:270-278) but "next" with no input nags (422-440). Not tested with real people (README). | M | MERGE to 3 steps |
| P-111 | B | Bank picker (hard-coded list of ~19 banks with brand colours) | Onboarding.tsx:79-100 | Brand marks/colours of real banks are reproduced by hand: trademark and maintenance exposure; an unlisted bank or credit union is a dead end. Does the choice change any behaviour? Not found in categorisation or import code read (unverified). | M | CUT unless it drives parsers |
| P-112 | B | Statement preview and column mapping | Onboarding.tsx:262-440 | Duplicates the Import page's mapping flow. | M | MERGE (reuse Import) |
| P-113 | B | Track-areas, goal, tone, frequent categories, category examples | userPreferences.ts:9-35; Onboarding.tsx:975-1189 | `categoryExamples` (merchant -> category pairs) are training data typed by hand at setup; useful for categorisation only if they become rules (unverified). | L | KEEP if wired to rules |
| P-114 | B | Setup state in browser storage | readSetup(userId) (Onboarding.tsx:222) | Same origin-reset risk as P-108: a half-finished setup may restart. | M | see P-108 |

## 10. Notifications, reminders, alerts

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-120 | A | Alerts page and bell | notifications.ts:220-451: bill, trial, document expiry, person date, goal, policy, pending, holding, sinking fund, review, proposal, reminder | Eleven alert kinds, in-app only. **No OS notification, so when the app is closed (most of the day) a due bill is silent.** Core promise of "bills" fails without it. | H | KEEP + Windows toast |
| P-121 | A | Severity urgent/soon/info | notifications.ts:96,461 | "Soon" window is a setting (HouseholdRules). Fine. | L | KEEP |
| P-122 | A | Read/dismiss state | `/api/notifications/state`, `read-all` | Fine. | - | KEEP |
| P-123 | A | Four surfaces for "what is due" | Alerts page, bell, Dashboard "Coming up", Bills > Due | Same facts four ways; each can disagree on windows. | M | MERGE into two |
| P-124 | A | Reminders | notifications.ts routes /api/reminders | Free-text reminders in a finance app, plus board sticky->reminder (P-093). | L | KEEP |

## 11. Money screens outside the three audited areas (nav-complete)

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-130 | A | Dashboard | Dashboard.tsx (617 lines); HomeBlocks.tsx | See P-104. | L | KEEP |
| P-131 | A | "Left to spend" | home.ts; HomeBlocks.tsx:81; recent fix for uncategorised (summary) | Depends on categorisation completeness; wrong when many rows are uncategorised (setting exists). | M | KEEP |
| P-132 | A | Accounts (11 kinds) | Accounts.tsx:46-56 | `property` and `vehicle` are account kinds **and** have separate Properties/Holdings pages; wealth-service.ts avoids double count only if linked (wealth-service.ts header). Two ways to record a house. | M | MERGE Properties into Accounts |
| P-133 | A | Account valuations, loan schedule | valuations.ts | Manual valuations for non-bank assets; OK. | - | KEEP |
| P-134 | A | Transactions list, edit, split, bulk categorise, tags, attachments | transactions.ts; organise.ts | Covered by import/categorisation audits. | ? | KEEP |
| P-135 | A | Budgets with rollover | budget-service.ts:1-7; budgets.ts | Single shared computation (good). Budget "suggest" looks back a setting. | L | KEEP |
| P-136 | A | Goals, pledges, pots | goals-service.ts; pots.ts | Goals, pots, sinking funds, pending items are four overlapping "money set aside / owed later" concepts. | M | MERGE into goals + bills |
| P-137 | A | Sinking funds | ledger.ts routes /sinking-funds | See P-136. | M | MERGE |
| P-138 | A | Pending items (money owed to/by you) | ledger.ts /pending, settle | See P-136. | M | MERGE |
| P-139 | A | Bills, subscriptions, EMIs, income (recurring) | recurring-service.ts; Bills.tsx 4 kinds + tabs due/calendar/plan/pending/all (Bills.tsx:103) | Five tabs. Policy premiums auto-create bills (policy-bill-service.ts:1-4): good. | L | KEEP |
| P-140 | A | Recurring detection | recurring.ts core detect; `/detect` | Heuristic; false positives on regular non-bills (unverified). | L | KEEP |
| P-141 | A | Policies (insurance) | Policies page; ledger.ts /policies | Renewal dates feed alerts. Good. | - | KEEP |
| P-142 | A | Properties with costs and values | Properties page; ledger.ts /properties | See P-132. | M | MERGE |
| P-143 | A | Holdings (gold, silver, bonds, deposits) at a daily rate | ledger.ts /holdings, holding-rates | User types the daily rate. Separate from Investments (P-144): "Holdings" vs "Investments" is unexplained to a lay user. | M | MERGE with Investments |
| P-144 | A | Investments: trades, splits, realised gains, XIRR | investments-service.ts:1-5 "values them at the latest recorded price" | **Prices are typed by hand** (Investments.tsx:253). Net worth and the plan go stale silently unless the person updates prices. Stale-price age shown? (unverified). Gains logic was audited 2026-10-21 (docs/audits). | H | KEEP + show price age everywhere |
| P-145 | A | Foreign currency, exchange rates | fx.ts; fx-service.ts; engine main.ts passes `fxRefreshHandler({enabled:false})` | Rates are manual on desktop; stale-rate flagging exists as a setting. | M | KEEP |
| P-146 | A | Reports: monthly, fiscal year, category/payee, cash flow, print/PDF | reports.ts; Reports.tsx | Not re-read. | ? | KEEP |
| P-147 | A | Plan: horizon, roadmap, projection | core/plan.ts:12-30,71-82,322-324 | Single deterministic path; **no tax** on any return (grep: no tax/volatility in plan.ts); defaults equity 12%, debt 7.5% nominal pre-tax vs inflation 6% - post-tax debt at a 30% slab is below inflation, so the plan is optimistic. Independence number = expenses x inflation / 3.5% (plan.ts:322-324). 16 horizons up to 75 years imply precision that does not exist. | H | KEEP + after-tax returns, a range instead of one line |
| P-148 | A | Seven plan templates + own-template designer | planTemplates.ts; plan-template-service.ts | Seven named strategies with sources is content, not function; each carries guardrails checked against real figures (good idea). | M | KEEP 3, MERGE rest |
| P-149 | A | Tags & merchants, "from payees" | organise.ts | Two more taxonomies beside categories and rules. | M | MERGE tags into categories |
| P-150 | A | Refund linking, duplicate review, transfer review | statementRealities.ts; transfers.ts | Import audit covers. | ? | KEEP |

## 12. Windows app (installer, update, protection)

| ID | St | Feature | What / evidence | Flaws | Sev | Verdict |
|---|---|---|---|---|---|---|
| P-160 | B | Installer first run | NSIS per-user; WebView2 bootstrapper (tauri.conf.json) | Downloads WebView2 on Windows 10 without it (README:51): needs internet once. SmartScreen warning until code-signed. | M | KEEP |
| P-161 | B | Engine start and splash | src-tauri/src/main.rs setup | Failure shown on the splash with a log path (main.rs). | - | KEEP |
| P-162 | B | One window at a time | single-instance plugin | Good: two copies would corrupt the one-session database. | - | KEEP |
| P-163 | B | Auto-update prompt | main.rs check_for_update: 5 s after launch, native dialog, download, install, restart | Silent on any failure. Choosing "Later" is not remembered, so the prompt returns at every launch. No manual "check for updates" or "what's new" screen. Release notes shown are plain text. | M | KEEP + remember deferral |
| P-164 | B | Claim "Nothing is sent anywhere" | tauri.conf.json:32; README:31 | The update check contacts github.com every launch (IP address and app version are visible to GitHub). The sentence is no longer strictly true. | M | change the wording |
| P-165 | B | Database copy before migration | engine/main.ts | See P-053. | M | KEEP |
| P-166 | B | Tamper check (signed manifest of the engine folder) | main.rs verify_integrity:80-94; sign-integrity.mjs | Covers `resources/engine` only; the Rust executable that does the check is not itself checked, so patching `main.exe` removes the check and the licence gate. Hashes every file under resources at each launch (node.exe, node_modules, web): launch cost unmeasured. It is a deterrent, not DRM; say so. | M | KEEP |
| P-167 | B | Licence gate | main.rs ensure_licensed:106-143; issue-license.mjs | Offline signed file. Not bound to a machine or a name shown to the user; one file can be passed to anyone; no revocation or expiry. **`blocking_show` dialogs run inside `setup()` on the main thread (main.rs:111-141): unverified that they render and return on a real release build - must be tested before shipping.** The father's existing install will hit this gate on the next update. | H | KEEP + test, plus show holder name in Settings |
| P-168 | B | One signing key for updates, integrity and licences | PUBKEY const in main.rs:26 | A single secret (Desktop\Financiere-signing-key.pem, no password) can forge all three. Lose it and no installed copy can update; leak it and anyone can mint licences. | H | KEEP + password, offline copy, rotation plan |
| P-169 | B | Release script | scripts/release.mjs | Not yet run end to end (the first release was in progress). | ? | KEEP |

---

## Overlap and removal summary

Merge: Alerts/bell/Coming up/Bills-due (P-123); goals/pots/sinking funds/pending items (P-136..138); Properties into Accounts (P-132, P-142); Holdings into Investments (P-143); tags into categories (P-149); command palette into search (P-067); Onboarding statement preview into Import (P-112); the six CSV exports (P-054); the two backup concepts (P-050, P-053).

Cut on the desktop product: passkeys, SSO, API keys, devices list, embeddings (P-009..012, P-065), 11 of 13 themes (P-102), "Your words" (P-105), lease reader and photographed-statement reader (P-037, P-038), bank brand marks (P-111).

Cut or reconsider as non-finance: the whiteboard (P-091..093), identity numbers vault (P-023).

## Top flaws by severity (this register only)

1. P-005 sole owner locked out by a forgotten password.
2. P-050/P-051 backup is manual and can silently omit files.
3. P-108 per-launch random port likely wipes browser-stored preferences and setup state (verify).
4. P-167 licence dialogs inside `setup()` untested; gate binds to nothing.
5. P-168 single unprotected signing key controls updates, integrity and licences.
6. P-120 alerts do not leave the app.
7. P-144/P-147 stale hand-typed prices feed net worth, and the plan ignores tax.
8. P-082..P-084 GST: no credit notes, manual place of supply, ITC counted without eligibility.
9. P-025 "private" accounts are readable by the owner through backup.

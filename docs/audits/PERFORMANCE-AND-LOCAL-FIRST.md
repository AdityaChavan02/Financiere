# Speed audit, and the way to a local-first Financiere

| | |
|---|---|
| Date | 2026-10-16 |
| What was asked | Data stored only on the person's own devices (desktop, phone, tablet) and kept in step over the internet; processing may happen in the cloud; minimum latency everywhere; find every slow place; at least 10x faster, more accurate and more efficient. |
| How it was measured | Three scripts in `tools/` (`bench-api.mjs`, `bench-web.mjs`, `bench-nav.mjs`) against the live Docker stack and against a throw-away household of **63,626 transactions over seven years** (the demo family, multiplied; `financer_scale` database). Same machine, same browser (Edge), before and after. |
| Caveat that applies to every number | Windows adds about 15 ms to every local network call (even a static file), so small client-measured times are floor-limited. Server-side times come from the API's own request log where stated. |

## 1. The short answer

| Question | Answer |
|---|---|
| Is the app slow? | Not for a new household. For a household with years of history it was: the home screen took **1.6 s**, insights **1.5 s**, categories **0.7 s**. |
| Did we reach 10x? | **Yes where it mattered and was slow** (the screens that read the whole history): 12x to 46x. **No on the browser's own start-up** (about 0.55 s, which is the browser booting the app): 1.1x to 1.6x. That part is not a code problem; section 6 says what removes it. |
| Can the data live only on the person's devices? | **Yes, and it has been tested, not assumed.** The existing server (all 25 migrations and its SQL, unchanged; 18 representative routes exercised) runs on PGlite, Postgres compiled to WebAssembly, inside the app's own process. A 63,000-transaction household reopens in **0.6 s** and `/api/home` answers in **129 ms** there, with no network at all. |
| What is left? | The sync layer, packaging the engine for phones, and per-member keys for private accounts. Designed in section 7 with the order to build it. |

## 2. What was found, and fixed

Each row is a place where time was lost. "Before/after" is the same query or endpoint on the same 63,626-transaction household unless noted.

| # | Where | Cause | Fix | Before → after |
|---|---|---|---|---|
| F1 | **Every screen that reads transactions** (95 call sites in 30 files) | `acct_visible(account, person)`, the privacy check, is a function Postgres calls **once per transaction row**: 10 µs each, so 640 of the 660 ms of a category count | `visible_accounts(person)` returns the set once; queries ask `account IN (SELECT visible_accounts(...))`, a hash lookup. Migration 024. Rules unchanged; the 320 existing tests, including the privacy ones, pass | one query: **657 → 41 ms**, 34x fewer pages read |
| F2 | Insights (and so the home screen) | The date window was written through a shared CTE (`m.s`), so the date index could not be used and the whole 52,000-line history was scanned to keep three months | `WITH m AS NOT MATERIALIZED`: the dates become plain bounds | one query: **220 → 16.6 ms** |
| F3 | `/api/home` and `/api/insights` | Independent reads waited for each other (the home screen runs 33 queries, several one after another) | They start together (`Promise.all`); results are used in the same order, so the output is identical | small household: home 78 → 58 ms |
| F4 | Categories list | A count subquery per category | One grouped count, plus a covering index (migration 025) | **679 → 32 ms** |
| F5 | Search as you type | `payee ILIKE OR memo ILIKE OR notes ILIKE OR amount`: notes and amount had no index, and Postgres prices an OR of text conditions as a full scan | Notes and amount indexed (025); the search is now a union of one indexed lookup per column | **195 → 15 ms** |
| F6 | Home "set-up" checklist | Counted every transaction | Reads the per-account count the database already maintains (`account_totals`), same number | 45 → 11.5 ms |
| F7 | Budgets | `to_char(date,'YYYY-MM') = $1` hides the date from the index | Written as a date range | scales with the month, not the history |
| F8 | Budgets | Four steps in sequence where two would do | Independent reads start together | one round trip fewer |
| F9 | **Opening the app** | The start was a relay: HTML → script → "who am I?" → the screen's code → the screen's data (four waits in a row) | `lib/prefetch.ts` starts all of them together before React draws; every other screen's code is fetched when the browser is idle (not on a metered link) | 4 waits → 1 |
| F10 | Opening the app a second time | Everything was fetched again | `lib/persist.ts` keeps the last data in the browser's own storage and puts it back before the first screen is drawn; signing out wipes it; a new build, another person, or data over a week old is discarded | warm loads make 2 data requests instead of 6–9 |
| F11 | Page weight | The 124 KB chart library was loaded on every screen; 65 script files, 45 of them one-icon files | Charts load only on chart screens; icons grouped; small pieces merged | 65 → 30 script files. A screen now makes 37–44 requests (it was 25–42) because the other screens' code is fetched while idle; a cold first visit transfers 760 KB instead of 526 KB for that reason |

New tests: `scale.test.ts` loads 40,000 transactions and holds the heavy screens to a time budget and the category count to exactly 40,000. Run against the old code it fails all four budgets (home 2.65 s, insights 2.0 s, categories 2.26 s, search 133 ms); on the new code it passes.

What the last browser run caught, and was fixed: the saved-data feature made the login page trust a remembered sign-in (so a signed-out person could not reach the form), showed a remembered Settings page as fresh, and would have let the Board canvas write an older copy of itself back to the server. Now a remembered sign-in only paints the first frame and is always re-checked, everything remembered is refreshed on first use, and the Board is never saved. The same run found the empty "getting started" cell that the old load order had hidden. Final state: core 258, API 324, web unit 38 and browser 42 tests pass.

## 3. Results

### 3.1 The server, on a household with years of history (63,626 transactions)

Client-measured p50 in ms (includes the ~15 ms floor); API running natively against Postgres 18.

| Endpoint | Before | After | Faster |
|---|---|---|---|
| `/api/home` (dashboard) | 1,579 | 45 | **35x** |
| `/api/insights` | 1,455 | 31 | **47x** |
| `/api/categories` | 679 | 32 | **21x** |
| `/api/search?q=food` | 195 | 15 | **13x** |
| `/api/plan` | 46 | 30 | 1.5x |
| `/api/goals` | 44 | 32 | 1.4x |
| All 22 screens' endpoints added up | 4,280 | 461–531 | 8–9x (roughly 20x once the 22 × 15 ms floor is taken out) |

On a small household (684 transactions) nothing was slow to begin with, and it still improved on the live stack: `/api/home` 99 → 33 ms and `/api/insights` 61 → 31 ms (client-measured), all 22 endpoints added up 516 → 400 ms.

### 3.2 The browser, old build against new build, same 63k-transaction backend

Time until the screen shows its heading and no loading placeholder, measured inside the page from navigation start.

| Screen (warm, second visit) | Old, 0 ms latency | New | Old, 80 ms latency | New |
|---|---|---|---|---|
| Dashboard | 933 | 765 | 1,232 | 971 |
| Transactions | 737 | 587 | 1,146 | 817 |
| Accounts | 657 | 576 | 1,014 | 791 |
| Plan | 703 | 700 | 1,449 | 912 |

Inside the open app (click to content, 80 ms latency, first visit of each screen, median of 7): **300 → 186 ms**; about 70 ms of both is the test harness itself.

So the browser side improved **1.0x to 1.6x**. A warm load is about 560 ms and the trace shows where it goes: roughly 250 ms running our JavaScript, 110 ms laying out the page, the rest waiting on the browser. That is the cost of starting a web app, not of our queries.

### 3.3 The same engine on the device (PGlite), 63,626 transactions

| | Result |
|---|---|
| Migrations on PGlite (Postgres 18.6 compiled to WebAssembly) | all 25 apply unchanged |
| API routes on PGlite | the 18 routes exercised all answer 200; on the small household their payload sizes match Postgres exactly |
| Reopen the saved database | **0.6–0.9 s** |
| First import of 63k transactions | 10 s (one time) |
| Data on disk | 77 MB (plus 145 MB of pre-allocated write-ahead log that can be trimmed) |
| Memory (whole server and database in one process) | 472 MB |
| `/api/home` | **129 ms** (was 1,579 ms over the network) |
| `/api/insights` | **80 ms** (was 1,455) |
| `/api/categories` | 50 ms (was 679) |
| `/api/search` | 30 ms (was 195) |

PGlite is about three times slower per query than native Postgres, so the heavy screens would still gain from keeping totals up to date as data is written (section 6, item 3).

## 4. What "accuracy" means here, and what was checked

| Measure | Status |
|---|---|
| Money arithmetic | Exact: whole minor units (bigint), never floating point. Unchanged. |
| Did the speed-ups change any number? | No. The rewritten privacy check is the same rule, tested by the existing privacy and sharing suites (320 tests pass). The rewritten view returned the identical total and row count (52,212 lines) as the old one on the scale data. The scale test checks the category count is exactly 40,000. |
| Reading documents (OCR) | A separate measure, covered in `OCR-ENGINE-COMPARISON.md`. A 10x gain in accuracy is not a meaningful target there: the readers are already near the benchmark's best, and the open item is measuring real phone photos. |

## 5. Still slow or unmeasured

| Item | What it is | Next step |
|---|---|---|
| Browser start-up | ~560 ms to first content, set by the browser | Section 6 |
| Sign-in | Typically 50–220 ms, but 1.6 s and 3.5 s were seen once each (password hashing competing with other work in a busy container) | Watch it; hash on a separate worker if it repeats |
| Plan, goals, notifications, accounts at 63k | 20–45 ms each: many small queries, each a little slower with history | Fold into the keep-totals-up-to-date work |
| Real phone, real network | Not measured; the 80 ms profile is an emulation | Measure on a handset once a build exists |
| Writes | Adding a transaction is one round trip plus a refetch of what it touched | Optimistic update (the screen changes at once, the server confirms) |

## 6. How to make start-up and every interaction near-instant

The browser cost cannot be tuned away; it is removed by not paying it often. Ordered by payoff:

1. **A resident app.** In a desktop app (Tauri) or an installed PWA the window and engine stay running, so "opening a screen" is a route change inside a warm process: tens of milliseconds, the same as the 70 ms harness floor seen above.
2. **Data on the device** (section 7): no network round trip at all. A read is a query in the same process.
3. **Keep totals up to date as data is written** (a small `monthly_totals` table maintained in the same transaction), so the dashboard reads dozens of rows rather than summing thousands. This is what brings the on-device home screen from ~130 ms to under 30. It must be proven equal to the existing view, the way the view rewrite was.
4. **Shell first**: draw the navigation and the screen's frame from the saved data in the first frame and fill in as data arrives.
5. **Optimistic writes**: the screen changes the moment a person saves; the engine confirms.

## 7. The local-first design

### 7.1 Principle

Every device runs **the same engine** (the code that is today `apps/api` plus `packages/core`) over its own embedded Postgres. The screens talk to the engine in the same process, not across the internet. The internet is used only to keep devices in step and, when asked, for heavy processing.

```
 desktop (Tauri)            phone / tablet (Tauri mobile or installed app)
 ┌──────────────────┐        ┌──────────────────┐
 │ screens (React)  │        │ screens (React)  │
 │ engine + PGlite  │        │ engine + PGlite  │      relay: stores only
 │ keys, on device  │◄──────►│ keys, on device  │◄──►  encrypted change
 └──────────────────┘  sync  └──────────────────┘      packets, no data
```

### 7.2 Why PGlite

| Option | Verdict |
|---|---|
| **PGlite** (Postgres in WebAssembly, Apache-2.0, includes pgvector and pg_trgm) | **Chosen.** Tested above: our migrations and SQL run unchanged. One engine on desktop, phone and browser. |
| SQLite | Fast and small, but the 19,000 lines of Postgres-specific SQL (views, `FILTER`, `make_interval`, uuid and array types, the privacy function) would all be rewritten. Months of work and a fresh set of bugs in money code. |
| A native Postgres sidecar | Fastest per query, desktop only, and pgvector needs its own Windows build. Keep as an option for very large households. |

### 7.3 Syncing devices without a server that holds the data

1. **Every change is also written as an operation** (table, row, the fields changed, a hybrid-logical-clock time, the device) into a `sync_ops` table in the same transaction. Balances and totals are derived by the existing triggers on each device, never copied.
2. **Packets are encrypted on the device** with a household key (XChaCha20-Poly1305) the relay never has. The relay only stores and forwards opaque packets and can be anyone's server, including the person's own.
3. **A new device joins** by scanning a code from a device already in the household; the key travels over that pairing, not the relay.
4. **Conflicts**: each field takes the latest write by clock; transactions are append-only; deletes are tombstones; after merging, a check re-validates what must always hold (a split adds up to its total, both halves of a transfer exist, no duplicate import) and repairs or flags what does not.
5. **Private accounts**: today the server hides them. When every device holds a copy, "hidden" must mean *not present*. Each private account gets its own key, shared only with the people allowed to see it; other devices simply never receive those rows. Household totals on their devices already exclude them, as the current rule does.
6. Precedent: Actual Budget (open source) is the closest shipping design: local database, change messages, optional end-to-end encryption on a thin sync server. ElectricSQL and PowerSync were considered; both assume the authoritative copy sits in a server database, which is what this design avoids.

### 7.4 Cloud processing, kept optional and minimal

The only things that should leave the device are requests the person starts: reading a hard document with a larger model, the assistant, live prices. Each sends the least needed (as `/api/scan/suggest` already does: payee, amount, date), is stored nowhere, and is shown to the person beforehand. Nothing else leaves.

### 7.5 Build order

| Stage | What | Proof it works |
|---|---|---|
| 0 (done) | The speed work above; PGlite spike | Section 3 |
| 1 | **Desktop app**: Tauri 2 shell, the existing API as a packaged local process on a loopback port with a random per-launch token, PGlite in a folder on disk, screens unchanged. Data is already local. | The existing browser suite passes against it; reopen under 1 s on the 63k household |
| 2 | **Sync**: `sync_ops`, encrypted packets, relay (a small service), pairing | Two devices make conflicting edits offline and converge; the relay's storage contains nothing readable |
| 3 | **Phones and tablets**: run the engine inside the app's web view instead of as a process. Needs a runtime-neutral request layer in place of Fastify, and replacements for the few Node-only parts (`@node-rs/argon2`, `node:crypto` in 16 files, spreadsheet export, PDF text). The screens already use one function (`api()`), so that is the single seam. | Same suite, on a handset |
| 4 | **Keep totals up to date** (6.3), shell-first rendering, optimistic writes | Home under 30 ms on the 63k household on-device |
| 5 | Per-account keys for private accounts, device removal, recovery | Removed device cannot decrypt new packets |

### 7.6 Risks

| Risk | Note |
|---|---|
| Phone memory | 470 MB is for 63k transactions plus the server; a typical household is a tenth of that. Needs measuring on a mid-range handset. |
| Lost device and recovery | With no server copy, a recovery code the person keeps is mandatory. Product decision. |
| A second writer to the same money | Merge rules above; the check after merge is what makes the figures provably right. It needs its own property tests before release. |
| Loopback port on the desktop | Any local program could call it. Bind to 127.0.0.1 only, per-launch token, reject foreign origins. |
| Legal | Data held by the person changes the controller picture under DPDP and the relay is a processor of encrypted data. Counsel to confirm, as for the other open items. |

## 8. Reproducing the numbers

```
node tools/bench-api.mjs   http://127.0.0.1:3200 15      # endpoints, p50/p95
node tools/bench-web.mjs   http://127.0.0.1:3200         # screen loads (LATENCY_MS=80 to emulate a slower link)
node tools/bench-nav.mjs   http://127.0.0.1:3200         # click-to-content inside the open app
```

The PGlite experiment became the desktop app's engine, `apps/desktop/engine`. Its first form, the spike scripts, is in git history (commit dc3faf2, `tools/spikes/pglite`).

## Update 30/10/2026 (E3): API latency on the demo household

`node tools/bench-api.mjs <url> 15` against a private API on its own database, seeded with the demo family (`demo-seed-cli.ts`), 15 runs per endpoint, same machine as the rest of the work (about 45% loaded by other apps). Median (p50) and 95th percentile, milliseconds:

| Endpoint | p50 | p95 |
|---|---|---|
| /api/home | 60.3 | 169.5 |
| /api/insights | 46.0 | 55.8 |
| /api/goals | 32.1 | 47.3 |
| /api/notifications | 29.3 | 33.6 |
| /api/plan | 29.1 | 34.5 |
| /api/ledger/properties | 22.1 | 33.6 |
| every other endpoint tried (accounts, categories, transactions, recurring, bills, investments, settings, search, exchange rates) | 10 to 16 | 16 to 44 |

All 22 working endpoints answer in under 61 ms at the median; the sum of the 22 medians is 448 ms. Home and insights are the slowest and still inside the 100 ms click budget at the median (home's 95th percentile is 170 ms, one slow run in 15). Two paths the script lists, `/api/budgets` (needs a month) and `/api/reports/summary`, answer 400 and 404 and should be updated in the script. The script's login lookup was also fixed (it read the first `email:` in the seed file, not the demo login).

Not measured in this run: engine cold start, in-browser click-to-content time (`bench-nav.mjs`), first voice phrase, first assistant answer. They need the built app and a second server kept running, and the voice figures need the speech models; they remain open under E3.1.

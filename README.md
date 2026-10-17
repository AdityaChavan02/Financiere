# Financiere

A private, self-hosted finance app for a family and the businesses it runs. TypeScript end to end.

## Run it

```
python deploy/make_env.py          # once: creates deploy/.env with fresh secrets (never commit it)
docker compose -p financer -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Open http://127.0.0.1:3200 and create the household on first run. The port is bound to loopback only.

### Who can sign up

`FINANCER_REGISTRATION` in `deploy/.env` decides it:

- `first`: only the very first person creates a household (a private install). The default.
- `open`: anyone can sign up and gets their own household, each with their own login. Households cannot see each other.
- `closed`: nobody can sign up; people join by invitation.

`FINANCER_PRODUCT_NAME` sets the name shown on screens, in authenticator apps and on exports (default Financiere).

### Try it with a family's year of data

```
pnpm --filter @financer/api exec tsx src/demo/demo-seed-cli.ts --url http://127.0.0.1:3200
```

This creates a demo household (a 27-year-old, a spouse and two small children, with accounts, bills, a loan,
SIPs, gold, property, policies and a year of transactions) through the same API the screens use. The sign-in is
printed at the end and lives in `apps/api/src/demo/demo-seed.ts`. It needs sign-up to be `open`.

## What is in it

- **Personal**: accounts, transactions, transfers, categories and rules, budgets, reports, CSV/XLSX/JSON export.
- **Import**: bank CSV/XLSX statements with column mapping, running-balance verification, duplicate-safe re-import and undo.
- **Family**: people with encrypted identity details and encrypted documents; visibility is owner/admin, the person themself, and parents.
- **Business books**: double-entry ledger (balancing, immutability and period close enforced by the database), GST invoices and bills, payments, journal, P&L, balance sheet, trial balance, GST summary, receivables ageing.
- **Plan**: a Strategy tab with seven researched templates (and your own), a roadmap, budgets, goals and sinking funds. See `audit_reports/PLAN-TEMPLATES-RESEARCH.md`.
- **Scan**: photograph or upload a bill, receipt, policy, rent agreement, salary slip or statement. It is read **on the device** (nothing is sent anywhere to be read), sorted, checked to add up, and entered after you confirm. See "Reading documents" below.
- **Statement realities**: refunds matched to the purchase they undo, pending payments posted by the statement, rows two imports may both have brought in, policy premiums as bills, properties with their loan and value history.
- **UI**: right-hand panels open beside the page, not over it; light and dark, keyboard and screen-reader friendly (axe-scanned in tests), command palette, mobile layout.

## Reading documents (photos, PDFs)

Reading happens in the browser with PaddleOCR PP-OCRv6 through ONNX Runtime Web. The runtime, the PDF worker and the
models are served by the app itself, so no third party is contacted. Pasted text and PDFs that already contain text
work without any setup. **To read photos, install the models once per install:**

```
pnpm --filter @financer/web ocr:models            # fast + balanced + best (about 176 MB), checked against the source's SHA-256
pnpm --filter @financer/web ocr:models small      # or just one level
docker compose -p financer -f deploy/docker-compose.yml --env-file deploy/.env up -d --build   # the web image includes them
```

The models are PaddleOCR's (Apache-2.0) from `huggingface.co/snowfluke/ppu-paddle-ocr-models`. Details, the privacy design
and what has and has not been measured: `audit_reports/OCR-AND-DOCUMENT-READING.md`. Why this engine and not the other nine: `audit_reports/OCR-ENGINE-COMPARISON.md`.

## Speed

Years of history must open as fast as a month. The privacy check that ran once per transaction, a date index hidden
behind a shared query, and an unindexed search made the home screen take 1.6 s on 60,000 transactions; it is now about
45 ms. `apps/api/test/scale.test.ts` holds those screens to a budget on 40,000 transactions. The numbers, how they were
taken, and the plan for keeping each person's data only on their own devices (the engine runs on PGlite, tested):
`audit_reports/PERFORMANCE-AND-LOCAL-FIRST.md`.

```
node tools/bench-api.mjs http://127.0.0.1:3200 15     # every screen's data, p50/p95
LATENCY_MS=80 node tools/bench-web.mjs http://127.0.0.1:3200   # screen loads in a browser, on a slower link
node tools/bench-nav.mjs http://127.0.0.1:3200        # click to content inside the open app
```

## Develop

```
pnpm install
pnpm -r exec tsc --noEmit && pnpm exec biome check .
pnpm --filter @financer/core test && pnpm --filter @financer/api test
pnpm --filter @financer/web exec playwright test      # needs Postgres, uses Edge
```

## Moving data from Sure

`apps/api/src/migrate-sure-cli.ts` copies from a Sure database (read-only) into Financer. It is idempotent and verifies every account balance afterwards.

See `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/PROVENANCE.md`.

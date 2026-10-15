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
- **UI**: light and dark, keyboard and screen-reader friendly (axe-scanned in tests), command palette, mobile layout.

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

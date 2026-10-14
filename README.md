# Financer

A private, self-hosted finance app for a family and the businesses it runs. TypeScript end to end.

## Run it

```
python deploy/make_env.py          # once: creates deploy/.env with fresh secrets (never commit it)
docker compose -p financer -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Open http://127.0.0.1:3200 and create the household on first run. The port is bound to loopback only.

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

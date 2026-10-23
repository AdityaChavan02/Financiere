# Architecture

Financiere is one TypeScript codebase that runs in two ways: as a Windows app with everything inside it, and as a small server stack for a home server or hosting.

```
packages/core   pure domain logic: money, dates, rules, import mapping, reports, loans, goals, invoices. No I/O.
apps/api        Fastify API. Routes call services, services run SQL. Migrations in apps/api/migrations.
apps/web        The screens. React 19, Vite, Tailwind 4, Radix, React Query, lazy routes.
apps/desktop    The Windows app. A Tauri 2 window around a local engine (the same API and screens, with the database inside).
deploy          The server option: Dockerfile, nginx.conf, docker-compose.yml.
docs            Guide, design system, audits, research, roadmap.
tools           Benchmarks, the design check, the README screenshot script.
```

## Two ways to run the same code

| | Windows app | Server stack |
|---|---|---|
| Database | PGlite (PostgreSQL compiled to WebAssembly), in the engine process | PostgreSQL 18 with pgvector, in a container |
| Data lives in | `%APPDATA%\Financiere` | a Docker volume |
| Started by | the app window, which starts and stops its engine | `docker compose up` |
| Screens served by | the engine, with the same security headers as nginx | nginx |

The engine (`apps/desktop/engine`) runs the unchanged API. PGlite is one database session, so `engine/pglite-pool.ts` shares it safely: a transaction holds the session alone, other requests wait, and a request never waits on itself. The whole API test suite also runs on PGlite (`TEST_DB=pglite`).

## Principles

- Money is `bigint` minor units end to end; JSON carries integer strings. No floating point in any amount.
- Every household-owned row is scoped by `household_id`; private accounts are hidden in SQL, not in screens.
- Invariants live in the database (balanced entries, immutable ledger, period lock, gapless counters, running balances), so no code path can break them.
- One set of rules for every screen: totals come from shared views and shared core functions, so the home screen, budgets and reports can never disagree. A hand-worked example (`apps/api/test/ca-worked-example.test.ts`) pins the figures.
- Migrations are append-only and checksum-verified, and the checksum includes line endings.

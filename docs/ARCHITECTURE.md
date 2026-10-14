# Architecture

```
packages/core   pure domain logic (money, dates, rules, import mapping, reports, invoice maths); no I/O
apps/api        Fastify + PostgreSQL; routes -> services -> SQL; migrations in apps/api/migrations
apps/web        React 19 + Vite + Tailwind 4 + Radix; react-query; lazy routes
deploy          Dockerfile (api/web targets), nginx.conf, docker-compose.yml
```

Principles: money is bigint minor units end to end (JSON as integer strings); every household-owned row is scoped by `household_id`; invariants live in the database (balanced entries, immutable ledger, period lock, gapless counters, running balances) so no code path can break them.

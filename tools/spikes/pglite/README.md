# Spike: the real API on PGlite

Shows that the existing server, its migrations and its SQL run unchanged on PGlite (Postgres compiled to
WebAssembly), inside one process, with the data in a folder on disk. Results are in
`audit_reports/PERFORMANCE-AND-LOCAL-FIRST.md`, section 3.3.

Not part of the product: its dependencies are installed here only.

```
cd tools/spikes/pglite && npm install

# 1. a household with years of history (throw-away Postgres only!): seed the demo family, then multiply it
#    pnpm --filter @financer/api exec tsx src/demo/demo-seed-cli.ts --url http://127.0.0.1:<port>
#    psql -d <scale db> -f scale.sql
# 2. dump its data, without psql meta-lines, to scale-data.sql
#    pg_dump --data-only --rows-per-insert=500 --disable-triggers --exclude-table=schema_migrations <scale db> | grep -v '^[\]' > scale-data.sql

# 3. build the on-device database once, then reopen it and time the API
cd ../../../apps/api
BUILD=1 pnpm exec tsx ../../tools/spikes/pglite/engine-on-pglite.ts
pnpm exec tsx ../../tools/spikes/pglite/engine-on-pglite.ts
```

/**
 * PostgreSQL access: one pool, a transaction helper, and a small checksum-verified migration runner.
 * No ORM: the SQL is short, explicit and reviewable, and money columns are never coerced to floats
 * (node-postgres returns BIGINT as strings, which is exactly what we want).
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { checksumStillValid } from "./migration-checksums.js";

export type Queryable = Pick<pg.Pool | pg.PoolClient, "query">;

export function createPool(databaseUrl: string): pg.Pool {
  return new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // a runaway query must not hold a connection forever
    statement_timeout: 30_000,
  });
}

/** Run `fn` inside BEGIN/COMMIT; roll back on any error. */
export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* the original error is the one that matters */
    }
    throw err;
  } finally {
    client.release();
  }
}

function migrationsDir(): string {
  // works from source (src/) and from the bundled output (dist/)
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [join(here, "..", "migrations"), join(here, "migrations")]) {
    try {
      readdirSync(candidate);
      return candidate;
    } catch {
      /* try next */
    }
  }
  throw new Error("migrations directory not found");
}

export interface MigrationResult {
  applied: string[];
  alreadyApplied: number;
}

/**
 * Apply `NNN_name.sql` files in order, each in its own transaction, recording a checksum.
 * A previously-applied file whose content changed is an error: migrations are append-only.
 */
export async function migrate(pool: pg.Pool): Promise<MigrationResult> {
  const dir = migrationsDir();
  const files = readdirSync(dir)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort();
  const client = await pool.connect();
  try {
    // one migrator at a time, across processes
    await client.query("SELECT pg_advisory_lock(727274)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Map<string, string>();
    for (const row of (
      await client.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations")
    ).rows) {
      done.set(row.name, row.checksum);
    }
    const applied: string[] = [];
    for (const file of files) {
      const sql = readFileSync(join(dir, file), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const previous = done.get(file);
      if (previous !== undefined) {
        if (!checksumStillValid(file, previous, checksum)) throw new Error(`Migration ${file} was modified after it was applied`);
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [
          file,
          checksum,
        ]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
      applied.push(file);
    }
    return { applied, alreadyApplied: done.size };
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock(727274)");
    } finally {
      client.release();
    }
  }
}

/**
 * Applies the schema to a PGlite database with the same bookkeeping as apps/api/src/db.ts (same table, same
 * checksums), so a database can move between the server and the desktop app. Used by the engine and by the API
 * tests when they run on PGlite.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { checksumStillValid } from "../../api/src/migration-checksums.js";

/** The migration files not yet recorded as applied, without running anything. */
export async function pendingMigrations(db: PGlite, dir: string): Promise<string[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set(
    (await db.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
  );
  return readdirSync(dir)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort()
    .filter((f) => !done.has(f));
}

export async function migratePglite(db: PGlite, dir: string): Promise<string[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Map(
    (
      await db.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations")
    ).rows.map((r) => [r.name, r.checksum]),
  );
  const applied: string[] = [];
  for (const file of readdirSync(dir)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort()) {
    const sql = readFileSync(join(dir, file), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const previous = done.get(file);
    if (previous !== undefined) {
      if (!checksumStillValid(file, previous, checksum))
        throw new Error(`Migration ${file} was modified after it was applied`);
      continue;
    }
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [file, checksum]);
    });
    applied.push(file);
  }
  await db.exec("SET search_path TO public");
  return applied;
}

/** int8 and numeric as strings, exactly as node-postgres hands them to the API. */
export const PG_PARSERS = { 20: (v: string) => v, 1700: (v: string) => v };

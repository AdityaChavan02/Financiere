/** An empty in-memory PGlite with the app's extensions and schema, for tests that run the API on PGlite. */
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { migratePglite, PG_PARSERS } from "./migrate.js";

export async function memoryDatabase(migrationsDir: string): Promise<PGlite> {
  const db = new PGlite({ extensions: { vector, pg_trgm }, parsers: PG_PARSERS });
  await migratePglite(db, migrationsDir);
  return db;
}

import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { afterEach, describe, expect, it } from "vitest";
import { migratePglite, pendingMigrations } from "../engine/migrate.js";

const MIGRATIONS = fileURLToPath(new URL("../../api/migrations", import.meta.url));

let db: PGlite;
afterEach(async () => db.close());

describe("pendingMigrations", () => {
  it(
    "lists every migration before any have run, and none once they have",
    async () => {
      db = new PGlite({ extensions: { vector, pg_trgm } });
      const before = await pendingMigrations(db, MIGRATIONS);
      expect(before.length).toBeGreaterThan(0);

      await migratePglite(db, MIGRATIONS);

      expect(await pendingMigrations(db, MIGRATIONS)).toEqual([]);
    },
    20_000,
  );
});

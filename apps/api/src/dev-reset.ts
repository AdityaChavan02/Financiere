/**
 * DEVELOPMENT / TEST ONLY: drop everything in the database and re-apply migrations.
 * Refuses to run in production or against anything that is not clearly a local database.
 */
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";

const config = loadConfig();
if (config.NODE_ENV === "production") throw new Error("dev-reset must never run in production");
if (!/@(127\.0\.0\.1|localhost|db|financer-db-dev)[:/]/.test(config.DATABASE_URL)) {
  throw new Error("dev-reset refuses to run against a non-local database");
}
const pool = createPool(config.DATABASE_URL);
try {
  await pool.query("DROP SCHEMA public CASCADE");
  await pool.query("CREATE SCHEMA public");
  const r = await migrate(pool);
  console.log(`database reset; applied ${r.applied.length} migrations`);
} finally {
  await pool.end();
}

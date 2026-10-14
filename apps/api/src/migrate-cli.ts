import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";

const pool = createPool(loadConfig().DATABASE_URL);
try {
  const r = await migrate(pool);
  console.log(
    `applied ${r.applied.length} migration(s): ${r.applied.join(", ") || "none"}; already applied: ${r.alreadyApplied}`,
  );
} finally {
  await pool.end();
}

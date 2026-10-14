/**
 * Usage (inside the api container, or with tsx):
 *   node dist/migrate-sure-cli.js --email you@example.com --source postgres://user:pass@host:5432/db [--schema public] [--dry-run]
 * The source connection string is read from --source or the SURE_DATABASE_URL environment variable.
 * Prints counts only.
 */
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";
import { migrateFromSure } from "./sure-migration.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const email = arg("email");
const sourceUrl = arg("source") ?? process.env.SURE_DATABASE_URL;
if (!email || !sourceUrl) {
  console.error(
    "Need --email <your Financer login> and --source <Sure database URL> (or SURE_DATABASE_URL).",
  );
  process.exit(2);
}
const config = loadConfig();
const target = createPool(config.DATABASE_URL);
const source = createPool(sourceUrl);
try {
  await migrate(target);
  const s = await migrateFromSure({
    target,
    source,
    email,
    sureSchema: arg("schema") ?? "public",
    dryRun: process.argv.includes("--dry-run"),
    log: (l) => console.log(l),
  });
  console.log(JSON.stringify(s, null, 2));
  process.exit(s.balanceCheck.mismatches > 0 ? 3 : 0);
} finally {
  await target.end();
  await source.end();
}

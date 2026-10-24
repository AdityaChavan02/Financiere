import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";

const KEEP = 8;

/**
 * A consistent copy of the whole database, taken through the database itself (not by copying its folder while it
 * is open, which can capture half-written pages). Restore with `new PGlite({ loadDataDir: <the file> })`.
 * The oldest are dropped past a handful.
 */
export async function snapshot(db: PGlite, dataDir: string, why: string): Promise<string> {
  const dir = join(dataDir, "backups");
  mkdirSync(dir, { recursive: true });
  const dump = await db.dumpDataDir("gzip");
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${why}.tgz`;
  writeFileSync(join(dir, name), Buffer.from(await dump.arrayBuffer()));
  const all = readdirSync(dir).sort();
  for (const stale of all.slice(0, Math.max(0, all.length - KEEP)))
    rmSync(join(dir, stale), { recursive: true, force: true });
  return name;
}

/** Snapshots hold the same data the person may be erasing, so erasing removes them too. */
export function removeSnapshots(dataDir: string): void {
  rmSync(join(dataDir, "backups"), { recursive: true, force: true });
}

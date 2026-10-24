import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, describe, expect, it } from "vitest";
import { removeSnapshots, snapshot } from "../engine/snapshots.js";

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "financiere-snap-"));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("safety copies", () => {
  it("a snapshot restores to exactly what the database held, after the database has since changed", async () => {
    const data = temp();
    const db = new PGlite(join(data, "db"));
    await db.exec("CREATE TABLE t (v text); INSERT INTO t VALUES ('before the import')");
    const name = await snapshot(db, data, "before-import");
    await db.exec(
      "INSERT INTO t VALUES ('written by the bad import'); DELETE FROM t WHERE v = 'before the import'",
    );
    await db.close();

    const file = new File([readFileSync(join(data, "backups", name))], name);
    const restored = new PGlite({ loadDataDir: file });
    const rows = (await restored.query<{ v: string }>("SELECT v FROM t ORDER BY v")).rows.map((r) => r.v);
    expect(rows).toEqual(["before the import"]);
    await restored.close();
  }, 60_000);

  it("keeps only the most recent few, and erasing removes them all", async () => {
    const data = temp();
    const db = new PGlite();
    await db.waitReady;
    for (let i = 0; i < 10; i++) await snapshot(db, data, `n${i}`);
    expect(readdirSync(join(data, "backups")).length).toBe(8);
    removeSnapshots(data);
    expect(existsSync(join(data, "backups"))).toBe(false);
    await db.close();
  }, 120_000);
});

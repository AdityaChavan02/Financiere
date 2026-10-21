import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pglitePool, requestScope } from "../engine/pglite-pool.js";

let db: PGlite;
let pool: ReturnType<typeof pglitePool>;
const inRequest = <T>(id: number, fn: () => Promise<T>) => requestScope.run({ id }, fn);
const count = async () => Number((await pool.query("SELECT count(*)::int AS n FROM t")).rows[0]?.n);

beforeAll(async () => {
  db = new PGlite(); // in memory
  await db.exec("CREATE TABLE t (v text)");
  pool = pglitePool(db);
});
afterAll(async () => db.close());

describe("one database session shared by many requests", () => {
  it("a rolled-back transaction never takes another request's write with it", async () => {
    let releaseA: () => void = () => {};
    const gate = new Promise<void>((r) => {
      releaseA = r;
    });
    const a = inRequest(1, async () => {
      const c = await pool.connect();
      await c.query("BEGIN");
      await c.query("INSERT INTO t VALUES ('a')");
      await gate; // request B arrives while A's transaction is open
      await c.query("ROLLBACK");
      c.release();
    });
    const b = inRequest(2, async () => {
      await new Promise((r) => setTimeout(r, 20));
      await pool.query("INSERT INTO t VALUES ('b')");
    });
    await new Promise((r) => setTimeout(r, 60));
    expect(pool.waiting).toBe(1); // B waits for A instead of writing inside A's transaction
    releaseA();
    await Promise.all([a, b]);
    const rows = (await pool.query("SELECT v FROM t ORDER BY v")).rows.map((r) => r.v);
    expect(rows).toEqual(["b"]);
  });

  it("a request that holds a transaction can still use the pool without waiting on itself", async () => {
    await inRequest(3, async () => {
      const c = await pool.connect();
      await c.query("BEGIN");
      await c.query("INSERT INTO t VALUES ('c')");
      // the same request asks the pool directly (as audit() does inside a transaction)
      const seen = await Promise.race([
        pool.query("SELECT count(*)::int AS n FROM t"),
        new Promise((_, no) => setTimeout(() => no(new Error("waited on itself")), 2000)),
      ]);
      expect((seen as { rows: { n: number }[] }).rows[0]?.n).toBe(2);
      await c.query("COMMIT");
      c.release();
    });
    expect(await count()).toBe(2);
  });

  it("reports rowCount the way node-postgres does", async () => {
    expect((await pool.query("SELECT 1 FROM t LIMIT 1")).rowCount).toBe(1);
    expect((await pool.query("SELECT 1 FROM t WHERE v = 'nothing'")).rowCount).toBe(0);
    expect((await pool.query("UPDATE t SET v = v WHERE v IN ('b', 'c')")).rowCount).toBe(2);
    expect((await pool.query("INSERT INTO t VALUES ('r') RETURNING v")).rowCount).toBe(1);
    expect((await pool.query("DELETE FROM t WHERE v = 'r'")).rowCount).toBe(1);
  });

  it("runs a script of several statements sent without parameters, as node-postgres does", async () => {
    const r = await pool.query(
      "CREATE TABLE s (n int); INSERT INTO s VALUES (1), (2); SELECT count(*)::int AS n FROM s",
    );
    expect(r.rows[0]?.n).toBe(2);
    await pool.query("DROP TABLE s");
  });

  it("many requests at once run one after another and all land", async () => {
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        inRequest(100 + i, () => pool.query("INSERT INTO t VALUES ($1)", [`x${i}`])),
      ),
    );
    expect(await count()).toBe(27);
    expect(pool.waiting).toBe(0);
  });
});

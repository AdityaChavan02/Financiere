/**
 * A stand-in for pg.Pool over one PGlite database (Postgres compiled to WebAssembly, in this process).
 *
 * PGlite is a single database session, so two requests that each open a transaction must not interleave: if one
 * rolled back it would take the other's writes with it. The rule here is the one a real pool gives:
 *  - a transaction (pool.connect() ... release()) holds the session alone until it is released;
 *  - every other query waits its turn, one at a time;
 *  - a query issued by the same request that holds the session (or by code with no request, such as the
 *    background worker, while background code holds it) runs straight away inside that transaction, so a request
 *    can never wait on itself.
 * Which request is asking is known from an AsyncLocalStorage scope the engine opens for every HTTP request.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { PGlite } from "@electric-sql/pglite";

export const requestScope = new AsyncLocalStorage<{ id: number }>();

interface QueryResult {
  rows: Record<string, unknown>[];
  rowCount: number;
  fields: { name: string; dataTypeID: number }[];
}

type QueryArg = string | { text: string; values?: unknown[] };

export interface PglitePool {
  query(text: QueryArg, params?: unknown[]): Promise<QueryResult>;
  connect(): Promise<{ query: PglitePool["query"]; release: (err?: unknown) => void }>;
  end(): Promise<void>;
  on(event: string, listener: (...args: unknown[]) => void): PglitePool;
  /** How many callers are waiting for the session (for tests). */
  readonly waiting: number;
}

export function pglitePool(db: PGlite): PglitePool {
  // a FIFO lock with an owner
  let held = false;
  let owner: number | undefined; // request id holding the session; undefined = code outside any request
  let transactionOpen = false;
  const queue: (() => void)[] = [];

  const current = () => requestScope.getStore()?.id;
  const acquire = async (): Promise<void> => {
    if (!held) {
      held = true;
      return;
    }
    await new Promise<void>((resolve) => queue.push(resolve));
  };
  const release = () => {
    const next = queue.shift();
    if (next)
      next(); // the lock passes straight to the next waiter
    else held = false;
  };

  const exec = async (text: QueryArg, params?: unknown[]): Promise<QueryResult> => {
    const sql = typeof text === "string" ? text : text.text;
    const values = typeof text === "string" ? params : (text.values ?? params);
    // node-postgres sends a query without parameters as plain text, which may hold several statements (a setup
    // script); a prepared statement cannot, so such a query goes through exec and returns its last result
    const r =
      values === undefined || values.length === 0
        ? await db.query<Record<string, unknown>>(sql).catch(async (err: Error) => {
            if (!/multiple commands into a prepared statement/.test(err.message)) throw err;
            const all = await db.exec(sql);
            return all[all.length - 1] as Awaited<ReturnType<typeof db.query<Record<string, unknown>>>>;
          })
        : await db.query<Record<string, unknown>>(sql, values as unknown[]);
    return {
      rows: r.rows,
      // as node-postgres: rows returned for a query that returns rows, rows changed for one that does not
      // (PGlite reports affectedRows 0 for a SELECT, which would make every "does it exist?" check fail)
      rowCount: r.rows.length > 0 ? r.rows.length : (r.affectedRows ?? 0),
      fields: r.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })),
    };
  };

  // inside the session's own transaction: same request, or background code while background code holds it
  const isOwner = () => held && transactionOpen && owner === current();

  const pool: PglitePool = {
    async query(text, params) {
      if (isOwner()) return exec(text, params);
      await acquire();
      try {
        return await exec(text, params);
      } finally {
        release();
      }
    },
    async connect() {
      await acquire();
      transactionOpen = true;
      owner = current();
      let released = false;
      return {
        query: exec,
        release: () => {
          if (released) return;
          released = true;
          transactionOpen = false;
          owner = undefined;
          release();
        },
      };
    },
    async end() {
      await db.close();
    },
    on() {
      return pool;
    },
    get waiting() {
      return queue.length;
    },
  };
  return pool;
}

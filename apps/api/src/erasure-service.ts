/**
 * Erase a household: every row, every file, and the traces of its people in the audit log. What remains is a
 * receipt that says it happened, with a one-way fingerprint of the household and counts, and nothing else.
 */
import { createHash } from "node:crypto";
import type pg from "pg";
import type { BlobStore } from "./storage.js";

export interface ErasureReceipt {
  id: string;
  erasedAt: string;
  fingerprint: string;
  rowsRemoved: Record<string, number>;
  filesRemoved: number;
}

/** Every table that carries a household id, so the count before and after is complete without a list to maintain. */
async function householdTables(db: Pick<pg.Pool, "query">): Promise<string[]> {
  const { rows } = await db.query<{ table_name: string }>(
    `SELECT c.table_name FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public' AND c.column_name = 'household_id' AND t.table_type = 'BASE TABLE'
      ORDER BY c.table_name`,
  );
  return rows.map((r) => r.table_name);
}

export async function eraseHousehold(
  pool: pg.Pool,
  blobs: BlobStore,
  householdId: string,
): Promise<ErasureReceipt> {
  const tables = (await householdTables(pool)).filter((t) => t !== "households" && t !== "erasure_receipts");
  const client = await pool.connect();
  const rowsRemoved: Record<string, number> = {};
  let keys: string[] = [];
  try {
    await client.query("BEGIN");
    // permits deleting audit rows inside this transaction only
    await client.query("SELECT set_config('financer.erasure', 'on', true)");

    // the files first, while the rows that name them still exist
    const files = await client.query<{ storage_key: string }>(
      `SELECT storage_key FROM documents WHERE household_id = $1
       UNION ALL
       SELECT storage_key FROM transaction_attachments WHERE household_id = $1
       UNION ALL
       SELECT storage_key FROM document_trash WHERE household_id = $1`,
      [householdId],
    );
    keys = files.rows.map((r) => r.storage_key);

    for (const t of tables) {
      const n = await client.query(`SELECT count(*)::int AS n FROM "${t}" WHERE household_id = $1`, [
        householdId,
      ]);
      const count = (n.rows[0]?.n as number | undefined) ?? 0;
      if (count > 0) rowsRemoved[t] = count;
    }

    // the audit log names people and addresses; none of it outlives the household
    const people = await client.query<{ id: string }>("SELECT id FROM users WHERE household_id = $1", [
      householdId,
    ]);
    await client.query("DELETE FROM audit_events WHERE household_id = $1 OR user_id = ANY($2::uuid[])", [
      householdId,
      people.rows.map((r) => r.id),
    ]);
    // job rows and their payloads
    await client.query("DELETE FROM jobs WHERE household_id = $1", [householdId]);
    // everything else goes with the household: its tables all reference it with ON DELETE CASCADE
    await client.query("DELETE FROM households WHERE id = $1", [householdId]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  // files go after the rows, so a failure leaves orphan files to sweep, never records pointing nowhere.
  // the household's whole folder goes, which also takes any file no row pointed to any more
  await blobs.deleteTree(householdId);
  const filesRemoved = keys.length;

  // proof: nothing carrying the household id is left
  const left: string[] = [];
  for (const t of tables) {
    const n = await pool.query(`SELECT count(*)::int AS n FROM "${t}" WHERE household_id = $1`, [
      householdId,
    ]);
    if (((n.rows[0]?.n as number | undefined) ?? 0) > 0) left.push(t);
  }
  if (left.length > 0) throw new Error(`Erasure left rows behind in: ${left.join(", ")}`);

  const fingerprint = createHash("sha256").update(`financer:household:${householdId}`).digest("hex");
  const r = await pool.query<{ id: string; erased_at: Date }>(
    `INSERT INTO erasure_receipts (fingerprint, rows_removed, files_removed) VALUES ($1, $2, $3)
     RETURNING id, erased_at`,
    [fingerprint, JSON.stringify(rowsRemoved), filesRemoved],
  );
  const receipt = r.rows[0];
  if (!receipt) throw new Error("The erasure receipt was not recorded");
  return {
    id: receipt.id as string,
    erasedAt: (receipt.erased_at as Date).toISOString(),
    fingerprint,
    rowsRemoved,
    filesRemoved,
  };
}

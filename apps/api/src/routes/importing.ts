/**
 * Statement import, two steps so nothing is written until the user has seen it:
 *   POST /parse   file (CSV / XLSX) -> a table of cells. The UI runs the pure core functions on it
 *                 (header detection, column mapping, normalisation, balance check) and shows a preview.
 *   POST /commit  normalised rows -> stored, de-duplicated, auto-categorised, recorded as a batch.
 */

import { ImportCommit, type ImportRow, rowKeys, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import { refreshHoldings } from "../investments-service.js";
import { merchantFingerprint } from "../merchant-hints.js";
import { loadRules, pickCategory, runRules } from "../rules-service.js";
import { isSpreadsheetFile, MAX_ROWS, readCsv, readXlsx } from "../spreadsheet.js";
import { flagImportDuplicates, promotePending, suggestRefunds } from "../statement-reality-service.js";

export async function importRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.post("/parse", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request) => {
    requireWriter(request);
    const file = await request.file();
    if (!file) throw badRequest("Choose a file to upload");
    const buffer = await file.toBuffer();
    if (file.file.truncated)
      throw new HttpError(413, "too_large", `File is larger than ${app.config.MAX_UPLOAD_MB} MB`);
    if (buffer.length === 0) throw badRequest("The file is empty");

    try {
      const out = isSpreadsheetFile(buffer) ? readXlsx(buffer) : readCsv(buffer);
      return {
        filename: file.filename,
        sheetNames: out.sheetNames,
        rows: out.table,
        truncated: out.table.length >= MAX_ROWS,
      };
    } catch (err) {
      if (err instanceof HttpError) throw err;
      request.log.warn({ err }, "import parse failed");
      throw badRequest("That file could not be read. Is it a bank statement in CSV or Excel format?");
    }
  });

  app.post(
    "/commit",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const a = requireWriter(request);
      const input = ImportCommit.parse(request.body);
      const acct = await pool.query(
        "SELECT 1 FROM accounts WHERE id = $1 AND household_id = $2 AND acct_editable(id, $3)",
        [input.accountId, a.householdId, a.userId],
      );
      if (!acct.rowCount) throw badRequest("That account does not exist");

      const rowsForKeys: ImportRow[] = input.rows.map((r, i) => ({
        line: i + 1,
        date: r.date,
        description: r.description,
        reference: r.reference,
        amountMinor: BigInt(r.amountMinor),
        balanceMinor: null,
      }));
      const keys = rowKeys(rowsForKeys);
      const rules = await loadRules(pool, a.householdId);
      const savedHints = await pool.query<{ descriptor_hash: string; category_id: string }>(
        "SELECT descriptor_hash, category_id FROM user_category_hints WHERE user_id = $1 AND household_id = $2",
        [a.userId, a.householdId],
      );
      const hintMap = new Map(savedHints.rows.map((row) => [row.descriptor_hash, row.category_id]));

      const result = await withTransaction(pool, async (client) => {
        const batch = await client.query<{ id: string }>(
          `INSERT INTO import_batches (household_id, account_id, filename, row_count, imported_count, skipped_count, created_by)
         VALUES ($1,$2,$3,$4,0,0,$5) RETURNING id`,
          [a.householdId, input.accountId, input.filename, input.rows.length, a.userId],
        );
        const batchId = batch.rows[0]?.id as string;
        const dates: string[] = [];
        const amounts: string[] = [];
        const payees: string[] = [];
        const memos: string[] = [];
        const cats: (string | null)[] = [];
        const by: string[] = [];
        const extKeys: string[] = [];
        // purchases entered earlier as pending are posted by their statement row, not added again
        const absorbed = await promotePending(
          client,
          a.householdId,
          input.accountId,
          input.rows.map((r, i) => ({
            key: keys[i] as string,
            date: r.date,
            amountMinor: BigInt(r.amountMinor),
            text: `${r.description} ${r.reference}`.trim(),
          })),
          batchId,
          a.settings.pendingMatchDays,
        );
        input.rows.forEach((r, i) => {
          if (absorbed.has(keys[i] as string)) return;
          const fingerprint = merchantFingerprint(r.description, app.config.FIELD_ENCRYPTION_KEY ?? "");
          const hintedCategory = fingerprint ? hintMap.get(fingerprint) : undefined;
          const cat =
            hintedCategory ??
            pickCategory(rules, r.description, r.reference, BigInt(r.amountMinor), {
              postedOn: r.date,
              accountId: input.accountId,
            });
          dates.push(r.date);
          amounts.push(r.amountMinor);
          payees.push(r.description);
          memos.push(r.reference);
          cats.push(cat);
          by.push(hintedCategory ? "user" : cat ? "rule" : "");
          extKeys.push(keys[i] as string);
        });
        const ins = await client.query(
          `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, category_id,
                                   categorized_by, external_key, import_batch_id, created_by)
         SELECT $1, $2, d, a::bigint, left(p, 200), left(m, 500), c, b, k, $9, $10
           FROM unnest($3::date[], $4::text[], $5::text[], $6::text[], $7::uuid[], $8::text[], $11::text[])
                AS t(d, a, p, m, c, b, k)
         ON CONFLICT (account_id, external_key) WHERE external_key IS NOT NULL DO NOTHING`,
          [
            a.householdId,
            input.accountId,
            dates,
            amounts,
            payees,
            memos,
            cats,
            by,
            batchId,
            a.userId,
            extKeys,
          ],
        );
        const imported = ins.rowCount ?? 0;
        const promoted = absorbed.size;
        await client.query(
          "UPDATE import_batches SET imported_count = $1, skipped_count = $2 WHERE id = $3",
          [imported + promoted, input.rows.length - imported - promoted, batchId],
        );
        return { batchId, imported, promoted, skipped: input.rows.length - imported - promoted };
      });
      // everything else the rules can do (tags, merchants, exclusions...) for the freshly imported rows
      await runRules(pool, a.householdId, { importBatchId: result.batchId, record: "import" });
      // rows that may already be held under another key, and credits that may be refunds: listed for a yes or no
      const added = await pool.query<{ id: string }>(
        "SELECT id FROM transactions WHERE household_id = $1 AND import_batch_id = $2",
        [a.householdId, result.batchId],
      );
      const ids = added.rows.map((r) => r.id);
      const possibleDuplicates = await flagImportDuplicates(
        pool,
        a.householdId,
        result.batchId,
        ids,
        a.settings.importDuplicateDays,
      );
      const refundsFound = await suggestRefunds(pool, a.householdId, a.settings, { txIds: ids });
      await audit(pool, request, "import.commit", "import_batch", result.batchId, {
        imported: result.imported,
        skipped: result.skipped,
      });
      return reply.status(201).send({ ...result, possibleDuplicates, refundsFound });
    },
  );

  app.get("/batches", async (request) => {
    const a = requireWriter(request);
    const { rows } = await pool.query<{
      id: string;
      account_id: string;
      filename: string;
      row_count: number;
      imported_count: number;
      skipped_count: number;
      created_at: string;
    }>(
      `SELECT b.id, b.account_id, b.filename, b.row_count, b.imported_count, b.skipped_count, b.created_at::text
         FROM import_batches b WHERE b.household_id = $1
          AND NOT EXISTS (SELECT 1 FROM transactions t
                           WHERE t.import_batch_id = b.id AND NOT ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))))
          AND NOT EXISTS (SELECT 1 FROM trades t
                           WHERE t.import_batch_id = b.id AND NOT ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))))
        ORDER BY b.created_at DESC LIMIT 50`,
      [a.householdId, a.userId],
    );
    return {
      batches: rows.map((r) => ({
        id: r.id,
        accountId: r.account_id,
        filename: r.filename,
        rowCount: r.row_count,
        importedCount: r.imported_count,
        skippedCount: r.skipped_count,
        createdAt: r.created_at,
      })),
    };
  });

  /** Undo a whole import: removes the transactions it created. */
  app.delete<{ Params: { id: string } }>("/batches/:id", async (request) => {
    const a = requireWriter(request);
    const id = request.params.id;
    if (!/^[0-9a-f-]{36}$/.test(id)) throw badRequest("Invalid id");
    const blocked = await pool.query(
      `SELECT 1 FROM transactions WHERE import_batch_id = $1 AND NOT acct_editable(account_id, $2)
       UNION ALL
       SELECT 1 FROM trades WHERE import_batch_id = $1 AND NOT acct_editable(account_id, $2) LIMIT 1`,
      [id, a.userId],
    );
    if (blocked.rowCount) throw notFound("Import not found");
    const del = await pool.query(
      "DELETE FROM transactions WHERE import_batch_id = $1 AND household_id = $2",
      [id, a.householdId],
    );
    const trades = await pool.query<{ account_id: string }>(
      "DELETE FROM trades WHERE import_batch_id = $1 AND household_id = $2 RETURNING account_id",
      [id, a.householdId],
    );
    for (const accountId of new Set(trades.rows.map((r) => r.account_id))) {
      await refreshHoldings(pool, a.householdId, accountId, todayIn(a.settings.timezone));
    }
    await pool.query("DELETE FROM import_batches WHERE id = $1 AND household_id = $2", [id, a.householdId]);
    await audit(pool, request, "import.undo", "import_batch", id, { removed: del.rowCount });
    return { removed: del.rowCount };
  });
}

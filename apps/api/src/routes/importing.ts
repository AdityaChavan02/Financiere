/**
 * Statement import, two steps so nothing is written until the user has seen it:
 *   POST /parse   file (CSV / XLSX) -> a table of cells. The UI runs the pure core functions on it
 *                 (header detection, column mapping, normalisation, balance check) and shows a preview.
 *   POST /commit  normalised rows -> stored, de-duplicated, auto-categorised, recorded as a batch.
 */

import {
  accountEnding,
  analyzeStatement,
  continuityMessage,
  detectBankAndType,
  SENSITIVE_DETAIL_FIELDS,
  maskTail,
  extractStatementDetails,
  gateStatement,
  groupStatements,
  CategoryPreview,
  ImportCommit,
  type ImportRow,
  rowKeys,
  statementContinuity,
  todayIn,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { autoCategoriseStored, categoriseRows, learnChoice, toCategorizedBy } from "../categorise-service.js";
import { requireAuth, requireWriter } from "../app.js";
import { recordAccountDetails } from "../account-details-service.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import { refreshHoldings } from "../investments-service.js";
import { loadRules, runRules } from "../rules-service.js";
import { isSpreadsheetFile, MAX_ROWS, readCsv, readXlsx } from "../spreadsheet.js";
import { flagImportDuplicates, promotePending, suggestRefunds } from "../statement-reality-service.js";

/** Most statements one intake call reads. */
const MAX_INTAKE_FILES = 200;

interface IntakeFile {
  id: string;
  filename: string;
  ok: boolean;
  error?: string;
  bank?: string;
  accountType?: string;
  ending?: string | null;
  rowCount?: number;
  periodFrom?: string | null;
  periodTo?: string | null;
  openingMinor?: string | null;
  closingMinor?: string | null;
  proof?: "verified" | "unverified" | "broken";
  blockingIssues?: number;
  table?: unknown[][];
  truncated?: boolean;
  details?: Record<string, string | undefined>;
}

export async function importRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  /**
   * Many statements at once. Each file is read and checked on its own; one bad file never stops the others. The reply
   * holds what each statement says about itself (bank, kind, account ending, period, balances, proof, the details the
   * bank printed) and how the files group into accounts. The rows are not sent back: the person's screen asks for a
   * single file again (POST /parse) when it needs to fix one. Details are personal data: never logged.
   */
  app.post<{ Querystring: { table?: string } }>("/intake", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request) => {
    const a = requireWriter(request);
    const files: { name: string; buffer: Buffer | null; tooBig: boolean }[] = [];
    for await (const part of request.parts({ limits: { files: MAX_INTAKE_FILES } })) {
      if (part.type !== "file") continue;
      const buffer = await part.toBuffer();
      files.push({ name: (part.filename || "statement").slice(0, 200), buffer, tooBig: part.file.truncated });
    }
    if (files.length === 0) throw badRequest("Choose at least one file");

    const results: IntakeFile[] = [];
    for (const [i, f] of files.entries()) {
      const id = `f${i + 1}`;
      if (f.tooBig || !f.buffer || f.buffer.length === 0) {
        results.push({ id, filename: f.name, ok: false, error: f.tooBig ? `Larger than ${app.config.MAX_UPLOAD_MB} MB` : "The file is empty" });
        continue;
      }
      try {
        const out = isSpreadsheetFile(f.buffer) ? readXlsx(f.buffer) : readCsv(f.buffer);
        const analysis = analyzeStatement(out.table, { currency: a.currency });
        if (!analysis.layout) {
          results.push({ id, filename: f.name, ok: false, error: "This does not look like a bank statement" });
          continue;
        }
        const header = analysis.layout.headerRow;
        const { bank, accountType } = detectBankAndType(out.table.slice(0, header));
        const d = extractStatementDetails(out.table, header);
        const rec = analysis.reconciliation;
        results.push({
          id,
          filename: f.name,
          ok: true,
          bank,
          accountType,
          ending: accountEnding(d.fields.accountNumber),
          rowCount: analysis.rows.length,
          periodFrom: analysis.chronological[0]?.date ?? null,
          periodTo: analysis.chronological[analysis.chronological.length - 1]?.date ?? null,
          openingMinor: rec.status === "verified" ? rec.openingMinor.toString() : null,
          closingMinor: rec.status === "verified" ? rec.closingMinor.toString() : null,
          proof: rec.status,
          blockingIssues: analysis.issues.filter((x) => x.blocking).length,
          // the screen asks for the table when it needs to show and fix rows; summaries alone are cheap
          ...(request.query.table === "1" ? { table: out.table, truncated: out.table.length >= MAX_ROWS } : {}),
          // shown to the person masked; the full values travel only with the file itself (/parse) and the commit
          details: Object.fromEntries(
            Object.entries(d.fields).map(([k, v]) => [k, v !== undefined && SENSITIVE_DETAIL_FIELDS.has(k) ? maskTail(v) : v]),
          ),
        });
      } catch (err) {
        request.log.warn({ err: (err as Error).name }, "intake: a file could not be read");
        results.push({ id, filename: f.name, ok: false, error: "That file could not be read" });
      }
    }

    const known = await pool.query<{ id: string; name: string; institution: string; kind: string; last4: string }>(
      "SELECT id, name, institution, kind, last4 FROM accounts WHERE household_id = $1 AND id IN (SELECT visible_accounts($2::uuid))",
      [a.householdId, a.userId],
    );
    const groups = groupStatements(
      results.filter((r) => r.ok).map((r) => ({ id: r.id, bank: r.bank ?? "", accountType: r.accountType ?? "", ending: r.ending ?? null })),
      known.rows.map((k) => ({ id: k.id, name: k.name, institution: k.institution, accountType: k.kind, last4: k.last4 || null })),
    );
    return { files: results, groups };
  });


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
      const acct = await pool.query<{ currency: string }>(
        "SELECT currency FROM accounts WHERE id = $1 AND household_id = $2 AND acct_editable(id, $3)",
        [input.accountId, a.householdId, a.userId],
      );
      if (!acct.rowCount) throw badRequest("That account does not exist");
      const currency = acct.rows[0]?.currency ?? a.currency;

      const rowsForKeys: ImportRow[] = input.rows.map((r, i) => ({
        line: r.line ?? i + 1,
        date: r.date,
        description: r.description,
        reference: r.reference,
        amountMinor: BigInt(r.amountMinor),
        balanceMinor: r.balanceMinor === null ? null : BigInt(r.balanceMinor),
      }));
      // the gate: a statement whose balances do not add up is never written. The browser runs the same check, but
      // the server does not take its word for it.
      const proof = gateStatement(
        rowsForKeys,
        {
          openingMinor: input.statement?.openingMinor === undefined ? undefined : BigInt(input.statement.openingMinor),
          closingMinor: input.statement?.closingMinor === undefined ? undefined : BigInt(input.statement.closingMinor),
        },
        currency,
      );
      if (proof.status === "broken")
        throw new HttpError(422, "does_not_add_up", proof.message, { line: proof.line, reason: proof.reason });
      const verified = proof.status === "verified";
      const keys = rowKeys(rowsForKeys);
      // the one categoriser: the person's earlier choice for the payee, their rules, the built-in merchant list, then
      // the household's own model, sure-only. Each row gets its category and says how it was chosen.
      const rules = await loadRules(pool, a.householdId);
      const categorised = await categoriseRows(
        pool,
        a.householdId,
        a.userId,
        input.rows.map((r) => ({
          narration: `${r.description} ${r.reference}`.trim(),
          payee: r.description,
          memo: r.reference,
          amountMinor: BigInt(r.amountMinor),
          postedOn: r.date,
          accountId: input.accountId,
        })),
        { hintSecret: app.config.FIELD_ENCRYPTION_KEY ?? "", rules },
      );
      // categories the person chose in the review step win over every automatic choice, for every row of that payee
      const chosen = new Map(input.categoryChoices.map((c) => [c.payee, c.categoryId]));
      if (chosen.size > 0) {
        const mine = await pool.query<{ id: string }>("SELECT id FROM categories WHERE household_id = $1 AND id = ANY($2::uuid[])", [
          a.householdId,
          [...new Set(chosen.values())],
        ]);
        const ok = new Set(mine.rows.map((r) => r.id));
        for (const [payee, id] of chosen) if (!ok.has(id)) throw badRequest(`Unknown category for ${payee}`);
        for (const [payee, id] of chosen)
          await learnChoice(pool, a.userId, a.householdId, payee, id, app.config.FIELD_ENCRYPTION_KEY ?? "");
      }

      const result = await withTransaction(pool, async (client) => {
        const batch = await client.query<{ id: string }>(
          `INSERT INTO import_batches (household_id, account_id, filename, row_count, imported_count, skipped_count, created_by,
                                      verification, period_from, period_to, opening_minor, closing_minor, repairs_applied)
         VALUES ($1,$2,$3,$4,0,0,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [
            a.householdId,
            input.accountId,
            input.filename,
            input.rows.length,
            a.userId,
            verified ? "verified" : "unverified",
            proof.status === "unverified" ? null : proof.periodFrom,
            proof.status === "unverified" ? null : proof.periodTo,
            verified ? proof.openingMinor.toString() : null,
            verified ? proof.closingMinor.toString() : null,
            input.repairsApplied,
          ],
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
          const auto = categorised[i];
          const picked = chosen.get(r.description);
          dates.push(r.date);
          amounts.push(r.amountMinor);
          payees.push(r.description);
          memos.push(r.reference);
          cats.push(picked ?? auto?.categoryId ?? null);
          by.push(picked ? "user" : toCategorizedBy(auto?.provenance ?? null));
          extKeys.push(keys[i] as string);
        });
        // rows the person deleted on purpose earlier stay deleted (their keys are kept in transaction_tombstones)
        const tomb = await client.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM transaction_tombstones WHERE account_id = $1 AND external_key = ANY($2::text[])",
          [input.accountId, extKeys],
        );
        const deletedEarlier = tomb.rows[0]?.n ?? 0;
        const ins = await client.query(
          `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, category_id,
                                   categorized_by, external_key, import_batch_id, created_by)
         SELECT $1, $2, d, a::bigint, left(p, 200), left(m, 500), c, b, k, $9, $10
           FROM unnest($3::date[], $4::text[], $5::text[], $6::text[], $7::uuid[], $8::text[], $11::text[])
                AS t(d, a, p, m, c, b, k)
          WHERE NOT EXISTS (SELECT 1 FROM transaction_tombstones z WHERE z.account_id = $2 AND z.external_key = t.k)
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
        return { batchId, imported, promoted, deletedEarlier, skipped: input.rows.length - imported - promoted };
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
      if (input.details) {
        const seenOn = [...input.rows.map((r) => r.date)].sort().pop() ?? todayIn(a.settings.timezone);
        await recordAccountDetails(pool, app.cipher, {
          householdId: a.householdId,
          accountId: input.accountId,
          fields: input.details,
          seenOn,
          source: input.filename,
        });
      }
      // only a layout whose balances added up is remembered, so the memory never holds an unproven guess
      if (verified && input.layout)
        await pool.query(
          `INSERT INTO import_layouts (household_id, signature, mapping) VALUES ($1,$2,$3)
           ON CONFLICT (household_id, signature) DO UPDATE SET mapping = $3, used = import_layouts.used + 1, updated_at = now()`,
          [a.householdId, input.layout.signature, JSON.stringify(input.layout.mapping)],
        );
      // what the person taught in the review (a payee put in a category) also reaches what was already there, not only this file
      if (input.categoryChoices.length > 0)
        await autoCategoriseStored(pool, { householdId: a.householdId, userId: a.userId, secret: app.config.FIELD_ENCRYPTION_KEY ?? "", ids: null });
      await audit(pool, request, "import.commit", "import_batch", result.batchId, {
        imported: result.imported,
        skipped: result.skipped,
      });
      return reply.status(201).send({ ...result, verification: verified ? "verified" : "unverified", possibleDuplicates, refundsFound });
    },
  );

  /**
   * The category step of the review: the rows about to be imported grouped by payee, each with the category the one
   * categoriser would give it and how it chose. Nothing is written; the person's changes come back with the commit.
   */
  app.post("/category-preview", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request) => {
    const a = requireWriter(request);
    const input = CategoryPreview.parse(request.body);
    const own = await pool.query("SELECT 1 FROM accounts WHERE id = $1 AND household_id = $2 AND acct_editable(id, $3)", [
      input.accountId,
      a.householdId,
      a.userId,
    ]);
    if (!own.rowCount) throw badRequest("That account does not exist");
    const done = await categoriseRows(
      pool,
      a.householdId,
      a.userId,
      input.rows.map((r) => ({
        narration: `${r.description} ${r.reference}`.trim(),
        payee: r.description,
        memo: r.reference,
        amountMinor: BigInt(r.amountMinor),
        postedOn: r.date,
        accountId: input.accountId,
      })),
      { hintSecret: app.config.FIELD_ENCRYPTION_KEY ?? "", rules: await loadRules(pool, a.householdId) },
    );
    const groups = new Map<string, { payee: string; rows: number; totalMinor: bigint; votes: Map<string, number>; by: string; why: string }>();
    input.rows.forEach((r, i) => {
      const g = groups.get(r.description) ?? { payee: r.description, rows: 0, totalMinor: 0n, votes: new Map(), by: "", why: "" };
      g.rows += 1;
      g.totalMinor += BigInt(r.amountMinor);
      const c = done[i];
      const id = c?.categoryId ?? "";
      g.votes.set(id, (g.votes.get(id) ?? 0) + 1);
      if (c?.categoryId && !g.by) {
        g.by = c.provenance ?? "";
        g.why = c.why;
      }
      groups.set(r.description, g);
    });
    const list = [...groups.values()]
      .map((g) => {
        const top = [...g.votes.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
        return { payee: g.payee, rows: g.rows, totalMinor: g.totalMinor.toString(), categoryId: top || null, by: top ? g.by : "", why: top ? g.why : "" };
      })
      // the ones with no category first, then by how many rows they cover
      .sort((x, y) => Number(x.categoryId !== null) - Number(y.categoryId !== null) || y.rows - x.rows)
      .slice(0, 200);
    return { groups: list, payees: groups.size };
  });

  /** The column match remembered for a statement's headings, or null. The browser proves it again before using it. */
  app.get<{ Querystring: { signature?: string } }>("/layouts", async (request) => {
    const a = requireAuth(request);
    const signature = (request.query.signature ?? "").slice(0, 600);
    if (!signature) throw badRequest("Give the statement's headings");
    const r = await pool.query<{ mapping: unknown }>(
      "SELECT mapping FROM import_layouts WHERE household_id = $1 AND signature = $2",
      [a.householdId, signature],
    );
    return { mapping: r.rows[0]?.mapping ?? null };
  });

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
      verification: string;
      period_from: string | null;
      period_to: string | null;
      repairs_applied: number;
    }>(
      `SELECT b.id, b.account_id, b.filename, b.row_count, b.imported_count, b.skipped_count, b.created_at::text,
              b.verification, b.period_from::text, b.period_to::text, b.repairs_applied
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
        verification: r.verification,
        periodFrom: r.period_from,
        periodTo: r.period_to,
        repairsApplied: r.repairs_applied,
      })),
    };
  });

  /**
   * How the statements of one account join up in time: gaps, overlaps and balances that do not carry over (A2).
   * Built from the banks' own opening and closing balances, so manual entries do not create a false break.
   */
  app.get<{ Querystring: { accountId?: string } }>("/continuity", async (request) => {
    const a = requireAuth(request);
    const accountId = Uuid.parse(request.query.accountId);
    const acct = await pool.query<{ currency: string }>(
      "SELECT currency FROM accounts WHERE id = $1 AND household_id = $2 AND id IN (SELECT visible_accounts($3::uuid))",
      [accountId, a.householdId, a.userId],
    );
    if (!acct.rowCount) throw notFound("Account not found");
    const { rows } = await pool.query<{
      id: string;
      filename: string;
      period_from: string | null;
      period_to: string | null;
      verification: "verified" | "unverified";
      opening_minor: string | null;
      closing_minor: string | null;
    }>(
      `SELECT b.id, b.filename, b.period_from::text, b.period_to::text, b.verification,
              b.opening_minor::text, b.closing_minor::text
         FROM import_batches b
        WHERE b.household_id = $1 AND b.account_id = $2
        ORDER BY b.created_at`,
      [a.householdId, accountId],
    );
    const currency = acct.rows[0]?.currency ?? a.currency;
    const continuity = statementContinuity(
      rows.map((r) => ({
        id: r.id,
        filename: r.filename,
        periodFrom: r.period_from,
        periodTo: r.period_to,
        verification: r.verification,
        openingMinor: r.opening_minor === null ? null : BigInt(r.opening_minor),
        closingMinor: r.closing_minor === null ? null : BigInt(r.closing_minor),
      })),
    );
    return {
      ...continuity,
      links: continuity.links.map((link) => ({
        ...link,
        expectedMinor: "expectedMinor" in link ? link.expectedMinor.toString() : undefined,
        statedMinor: "statedMinor" in link ? link.statedMinor.toString() : undefined,
        message: continuityMessage(link, currency),
      })),
      unverifiedCount: rows.filter((r) => r.verification === "unverified").length,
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
    // a row the person has corrected since the import is theirs now: undoing the import must not throw their work away
    const del = await pool.query(
      "DELETE FROM transactions WHERE import_batch_id = $1 AND household_id = $2 AND NOT user_modified",
      [id, a.householdId],
    );
    const kept = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM transactions WHERE import_batch_id = $1 AND household_id = $2",
      [id, a.householdId],
    );
    const keptRows = kept.rows[0]?.n ?? 0;
    const trades = await pool.query<{ account_id: string }>(
      "DELETE FROM trades WHERE import_batch_id = $1 AND household_id = $2 RETURNING account_id",
      [id, a.householdId],
    );
    for (const accountId of new Set(trades.rows.map((r) => r.account_id))) {
      await refreshHoldings(pool, a.householdId, accountId, todayIn(a.settings.timezone));
    }
    await pool.query("DELETE FROM import_batches WHERE id = $1 AND household_id = $2", [id, a.householdId]);
    await audit(pool, request, "import.undo", "import_batch", id, { removed: del.rowCount, kept: keptRows });
    return { removed: del.rowCount, kept: keptRows };
  });
}

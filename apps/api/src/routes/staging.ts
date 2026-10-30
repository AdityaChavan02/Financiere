/**
 * Import of every format beyond the plain statement: QIF, OFX/QFX, Mint, YNAB, Actual, PDF statements
 * with a text layer, and CSVs of trades, accounts, categories, merchants and rules.
 *
 *   POST /stage             file -> a reviewable staged import (nothing is written)
 *   GET  /sessions/:id      what the file contains and which accounts it needs
 *   POST /sessions/:id/commit   write it, with the account choices made on the review screen
 */
import { type Staged, stagedFromJson, stagedToJson, todayIn, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import {
  commitStaged,
  decodeText,
  detectTableFormat,
  headersOf,
  parseByFormat,
  parseOfx,
  parsePdfStatementText,
  parseQif,
  pdfText,
  summarise,
} from "../import-service.js";
import { runRules } from "../rules-service.js";
import { isSpreadsheetFile, readCsv, readXlsx } from "../spreadsheet.js";
import { flagImportDuplicates, suggestRefunds } from "../statement-reality-service.js";
import { autoMatchTransfers } from "../transfers-service.js";

const TEMPLATES: Record<string, { header: string[]; example: string[][] }> = {
  accounts: {
    header: ["name", "type", "currency", "balance", "institution", "balance date"],
    example: [
      ["HDFC Savings", "bank", "INR", "125000.50", "HDFC Bank", "2026-04-01"],
      ["ICICI Amazon card", "credit_card", "INR", "-4500", "ICICI Bank", "2026-04-01"],
    ],
  },
  categories: {
    header: ["name", "parent", "kind", "color"],
    example: [
      ["Food", "", "expense", "#ea580c"],
      ["Dining out", "Food", "expense", "#dc2626"],
      ["Salary", "", "income", "#16a34a"],
    ],
  },
  merchants: {
    header: ["name", "website", "color"],
    example: [["Swiggy", "swiggy.com", "#ea580c"]],
  },
  trades: {
    header: ["date", "account", "ticker", "qty", "price", "fee", "side", "currency"],
    example: [
      ["2026-04-02", "Demat", "INFY", "10", "1500.50", "20", "buy", "INR"],
      ["2026-05-10", "Demat", "INFY", "4", "1650", "", "sell", "INR"],
    ],
  },
  rules: {
    header: ["name", "active", "effective date", "stop processing", "conditions", "actions"],
    example: [
      [
        "Swiggy to Food",
        "true",
        "",
        "false",
        '{"match":"all","items":[{"field":"payee","op":"contains","value":"swiggy"}]}',
        '[{"type":"set_category","categoryName":"Food"}]',
      ],
    ],
  },
  transactions: {
    header: ["date", "account", "payee", "memo", "category", "amount", "currency", "tags", "notes"],
    example: [["2026-04-01", "HDFC Savings", "Swiggy", "order 1", "Food", "-450.00", "INR", "trip", ""]],
  },
};

export async function stagingRoutes(app: FastifyInstance): Promise<void> {
  const { pool, config } = app;

  async function readTable(buf: Buffer): Promise<(string | number | null)[][]> {
    if (isSpreadsheetFile(buf)) return readXlsx(buf).table;
    return readCsv(buf).table;
  }

  app.post("/stage", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const a = requireWriter(request);
    let file: Buffer | null = null;
    let filename = "import";
    let truncated = false;
    const fields: Record<string, string> = {};
    for await (const part of request.parts()) {
      if (part.type === "file") {
        file = await part.toBuffer();
        filename = part.filename || filename;
        truncated = part.file.truncated;
      } else fields[part.fieldname] = String(part.value).slice(0, 100);
    }
    if (!file || file.length === 0) throw badRequest("Choose a file to upload");
    if (truncated) throw new HttpError(413, "too_large", `File is larger than ${config.MAX_UPLOAD_MB} MB`);
    const opts = z
      .object({
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
        dateOrder: z.enum(["dmy", "mdy"]).optional(),
        format: z.string().optional(),
      })
      .parse(fields);
    const currency = opts.currency ?? a.currency;
    const o = { currency, dateOrder: opts.dateOrder };

    let staged: Staged | null = null;
    const isPdf = file.subarray(0, 5).toString("latin1") === "%PDF-";
    if (isPdf) {
      let text = "";
      try {
        text = await pdfText(file);
      } catch (err) {
        request.log.warn({ err }, "pdf read failed");
        // a locked PDF is a different problem from a scanned one, and the fix is different
        if (/password/i.test(`${(err as Error)?.name ?? ""} ${(err as Error)?.message ?? ""}`))
          throw badRequest(
            "This PDF is password-protected, so it cannot be read. Open it, remove the password (or print it to a new PDF), and upload it again.",
          );
        throw badRequest("That PDF could not be read. Is it a bank statement with selectable text?");
      }
      staged = parsePdfStatementText(text, { currency, dateOrder: opts.dateOrder ?? "dmy" });
    } else if (isSpreadsheetFile(file)) {
      const table = await readTable(file);
      const f = opts.format ?? detectTableFormat(headersOf(table));
      if (!f) throw badRequest("This spreadsheet is a plain statement: use Import statement for it.");
      staged = parseByFormat(f, table, o);
    } else {
      const text = decodeText(file);
      const head = text.slice(0, 2000);
      if (/^\s*!(Type|Account|Option)/im.test(head)) staged = parseQif(text, o);
      else if (/<OFX>|OFXHEADER/i.test(head)) staged = parseOfx(text, currency);
      else {
        const table = readCsv(file).table;
        const f = opts.format ?? detectTableFormat(headersOf(table));
        if (!f) throw badRequest("This looks like a plain bank statement: use Import statement for it.");
        staged = parseByFormat(f, table, o);
      }
    }

    const hasAnything =
      staged.transactions.length +
        staged.trades.length +
        staged.accounts.length +
        staged.categories.length +
        staged.merchants.length +
        staged.rules.length >
      0;
    if (!hasAnything) throw badRequest(staged.warnings[0] ?? "Nothing could be read from that file");

    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO import_sessions (household_id, user_id, format, filename, staged) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [a.householdId, a.userId, staged.format, filename.slice(0, 200), stagedToJson(staged)],
    );
    const id = rows[0]?.id as string;
    return { sessionId: id, filename, summary: await summarise(pool, a.householdId, a.userId, staged) };
  });

  async function loadSession(householdId: string, id: string) {
    const { rows } = await pool.query<{
      staged: unknown;
      filename: string;
      status: string;
      batch_id: string | null;
    }>(
      `SELECT staged::text AS staged, filename, status, batch_id FROM import_sessions
        WHERE id = $1 AND household_id = $2 AND expires_at > now()`,
      [id, householdId],
    );
    const r = rows[0];
    if (!r) throw notFound("That import has expired. Upload the file again.");
    return {
      staged: stagedFromJson(r.staged as string),
      filename: r.filename,
      status: r.status,
      batchId: r.batch_id,
    };
  }

  app.get<{ Params: { id: string } }>("/sessions/:id", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    const s = await loadSession(a.householdId, id);
    return {
      filename: s.filename,
      status: s.status,
      summary: await summarise(pool, a.householdId, a.userId, s.staged),
    };
  });

  app.delete<{ Params: { id: string } }>("/sessions/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    await pool.query("DELETE FROM import_sessions WHERE id = $1 AND household_id = $2", [id, a.householdId]);
    return { ok: true };
  });

  const Commit = z.object({
    accountMap: z.record(
      z.union([
        z.object({ accountId: Uuid }),
        z.object({
          create: z.literal(true),
          kind: z.string().max(30).optional(),
          currency: z
            .string()
            .regex(/^[A-Z]{3}$/)
            .optional(),
        }),
      ]),
    ),
    createCategories: z.boolean().default(true),
  });

  app.post<{ Params: { id: string } }>(
    "/sessions/:id/commit",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const body = Commit.parse(request.body);
      const s = await loadSession(a.householdId, id);
      if (s.status === "committed") throw badRequest("This import was already completed");
      const today = todayIn(a.settings.timezone);
      const result = await withTransaction(pool, async (db) => {
        // claim the session so a double click cannot import twice
        const claim = await db.query(
          "UPDATE import_sessions SET status = 'committed' WHERE id = $1 AND status = 'staged'",
          [id],
        );
        if (!claim.rowCount) throw badRequest("This import was already completed");
        const r = await commitStaged(db, a.householdId, s.staged, {
          accountMap: body.accountMap,
          createCategories: body.createCategories,
          householdCurrency: a.currency,
          userId: a.userId,
          filename: s.filename,
          today,
          pendingMatchDays: a.settings.pendingMatchDays,
        });
        await db.query("UPDATE import_sessions SET batch_id = $2 WHERE id = $1", [id, r.batchId]);
        return r;
      });
      // everything the rules and the transfer matcher can do for the new rows
      await runRules(pool, a.householdId, { importBatchId: result.batchId, record: "import" });
      const pairs = await autoMatchTransfers(pool, a.householdId, today);
      // rows that may already be held under another key, and credits that may be refunds: listed for a yes or no
      const added = await pool.query<{ id: string }>(
        "SELECT id FROM transactions WHERE household_id = $1 AND import_batch_id = $2",
        [a.householdId, result.batchId],
      );
      const possibleDuplicates = await flagImportDuplicates(
        pool,
        a.householdId,
        result.batchId,
        added.rows.map((r) => r.id),
        a.settings.importDuplicateDays,
      );
      const refundsFound = await suggestRefunds(pool, a.householdId, a.settings, {
        txIds: added.rows.map((r) => r.id),
      });
      await audit(pool, request, "import.staged", "import_batch", result.batchId, {
        format: s.staged.format,
        transactions: result.transactions,
        trades: result.trades,
        duplicates: result.duplicates,
      });
      return reply
        .status(201)
        .send({ ...result, transfersFound: pairs.matched, possibleDuplicates, refundsFound });
    },
  );

  /** A starter file for each kind of record, so people know exactly what columns are read. */
  app.get<{ Params: { kind: string } }>("/templates/:kind", async (request, reply) => {
    requireAuth(request);
    const t = TEMPLATES[request.params.kind.replace(/\.csv$/, "")];
    if (!t) throw notFound("Unknown template");
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const csv = [t.header, ...t.example].map((r) => r.map(esc).join(",")).join("\r\n");
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="financer-${request.params.kind}-template.csv"`)
      .send(`﻿${csv}\r\n`);
  });
}

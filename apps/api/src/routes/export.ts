/**
 * Data out: CSV, XLSX and a full JSON backup. Exports are authenticated, household-scoped and
 * written with spreadsheet-formula protection (a payee called "=HYPERLINK(...)" must not run in Excel).
 */
import { money, toDecimalString } from "@financer/core";
import ExcelJS from "exceljs";
import type { FastifyInstance } from "fastify";
import Papa from "papaparse";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit } from "../audit.js";
import { fileStem } from "../brand.js";

/** Neutralise cells that spreadsheets would interpret as formulas. */
export function safeCell(value: string): string {
  if (/^-?\d+(\.\d+)?$/.test(value)) return value; // plain numbers, negatives included, cannot be formulas
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

const Filter = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  accountId: z.string().uuid().optional(),
});

interface ExportRow {
  posted_on: string;
  account: string;
  currency: string;
  payee: string;
  memo: string;
  category: string | null;
  amount_minor: string;
  is_transfer: boolean;
}

export async function exportRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;
  const stem = fileStem(app.config.PRODUCT_NAME);

  async function fetchRows(
    householdId: string,
    viewerId: string,
    f: z.infer<typeof Filter>,
  ): Promise<ExportRow[]> {
    const params: unknown[] = [householdId, viewerId];
    const where = [
      "t.household_id = $1",
      "($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))",
    ];
    if (f.from) {
      params.push(f.from);
      where.push(`t.posted_on >= $${params.length}`);
    }
    if (f.to) {
      params.push(f.to);
      where.push(`t.posted_on <= $${params.length}`);
    }
    if (f.accountId) {
      params.push(f.accountId);
      where.push(`t.account_id = $${params.length}`);
    }
    const { rows } = await pool.query<ExportRow>(
      `SELECT to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, a.name AS account, trim(a.currency) AS currency,
              t.payee, t.memo, c.name AS category, t.amount_minor::text, t.is_transfer
         FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         LEFT JOIN categories c ON c.id = t.category_id
        WHERE ${where.join(" AND ")}
        ORDER BY t.posted_on, t.id
        LIMIT 500000`,
      params,
    );
    return rows;
  }

  const HEADER = ["Date", "Account", "Payee", "Memo", "Category", "Amount", "Currency", "Transfer"];
  const toLine = (r: ExportRow): string[] => [
    r.posted_on,
    safeCell(r.account),
    safeCell(r.payee),
    safeCell(r.memo),
    safeCell(r.category ?? ""),
    toDecimalString(money(BigInt(r.amount_minor), r.currency)),
    r.currency,
    r.is_transfer ? "yes" : "",
  ];

  app.get("/transactions.csv", async (request, reply) => {
    const a = requireRole(request, "owner", "admin", "member", "viewer");
    const rows = await fetchRows(a.householdId, a.userId, Filter.parse(request.query));
    await audit(pool, request, "export.csv", "transaction", "", { rows: rows.length });
    const csv = `﻿${Papa.unparse([HEADER, ...rows.map(toLine)])}`;
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="${stem}-transactions.csv"`)
      .send(csv);
  });

  app.get("/transactions.xlsx", async (request, reply) => {
    const a = requireRole(request, "owner", "admin", "member", "viewer");
    const rows = await fetchRows(a.householdId, a.userId, Filter.parse(request.query));
    await audit(pool, request, "export.xlsx", "transaction", "", { rows: rows.length });
    const wb = new ExcelJS.Workbook();
    wb.creator = app.config.PRODUCT_NAME;
    const ws = wb.addWorksheet("Transactions", { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = [
      { header: "Date", key: "d", width: 12 },
      { header: "Account", key: "a", width: 24 },
      { header: "Payee", key: "p", width: 36 },
      { header: "Memo", key: "m", width: 30 },
      { header: "Category", key: "c", width: 22 },
      { header: "Amount", key: "n", width: 16, style: { numFmt: "#,##0.00" } },
      { header: "Currency", key: "u", width: 10 },
      { header: "Transfer", key: "t", width: 10 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      const [d, acct, payee, memo, cat, amount, cur, tr] = toLine(r) as [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      ws.addRow({ d, a: acct, p: payee, m: memo, c: cat, n: Number(amount), u: cur, t: tr });
    }
    const buf = await wb.xlsx.writeBuffer();
    return reply
      .header("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("content-disposition", `attachment; filename="${stem}-transactions.xlsx"`)
      .send(Buffer.from(buf));
  });

  /** Everything the household owns, as JSON: a portable backup that can be re-imported. */
  app.get("/backup.json", async (request, reply) => {
    // the whole household, private accounts included: only the owner may take that
    const a = requireRole(request, "owner");
    const q = async (sql: string) => (await pool.query(sql, [a.householdId])).rows;
    const data = {
      version: 1,
      exportedAt: new Date().toISOString(),
      household: (await q("SELECT id, name, currency, created_at FROM households WHERE id = $1"))[0],
      accounts: await q("SELECT * FROM accounts WHERE household_id = $1 ORDER BY created_at"),
      categories: await q("SELECT * FROM categories WHERE household_id = $1 ORDER BY created_at"),
      rules: await q("SELECT * FROM rules WHERE household_id = $1 ORDER BY created_at"),
      budgets: await q("SELECT * FROM budgets WHERE household_id = $1 ORDER BY month"),
      transactions: await q(
        "SELECT id, account_id, posted_on, amount_minor::text AS amount_minor, payee, memo, category_id, is_transfer, transfer_group, external_key FROM transactions WHERE household_id = $1 ORDER BY posted_on, id",
      ),
    };
    await audit(pool, request, "export.backup", "household", a.householdId);
    return reply
      .header("content-type", "application/json; charset=utf-8")
      .header("content-disposition", `attachment; filename="${stem}-backup.json"`)
      .send(JSON.stringify(data));
  });
}

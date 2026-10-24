/**
 * Backup, restore, and the exports that round-trip with the import formats (accounts, categories,
 * merchants, rules, trades as CSV; transactions as QIF).
 */
import { money, toDecimalString, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import Papa from "papaparse";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit } from "../audit.js";
import { BACKUP_VERSION, buildBackup, openBackup, restoreBackup, sealBackup } from "../backup-service.js";
import { fileStem } from "../brand.js";
import { badRequest, HttpError } from "../errors.js";
import { safeCell } from "./export.js";

const MAX_RESTORE_BYTES = 1024 * 1024 * 1024;

export async function backupRoutes(app: FastifyInstance): Promise<void> {
  const { pool, cipher, blobs, config } = app;
  const stem = fileStem(app.config.PRODUCT_NAME);

  app.post(
    "/api/export/backup",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request, reply) => {
      // everything, including accounts people keep private: only the owner may take that
      const a = requireRole(request, "owner");
      const body = z
        .object({
          passphrase: z.string().min(10, "Use at least 10 characters").max(200),
          includeFiles: z.boolean().default(true),
        })
        .parse(request.body);
      const payload = await buildBackup(pool, a.householdId, {
        cipher,
        blobs,
        includeFiles: body.includeFiles,
        maxFileBytes: 400 * 1024 * 1024,
      });
      const sealed = await sealBackup(payload, body.passphrase);
      await audit(pool, request, "export.backup", "household", a.householdId, {
        version: BACKUP_VERSION,
        files: payload.files.length,
        skipped: payload.skipped.length,
      });
      const stamp = todayIn(a.settings.timezone);
      reply
        .header("content-type", "application/octet-stream")
        .header("content-disposition", `attachment; filename="${stem}-backup-${stamp}.fncrbak"`)
        .header("cache-control", "no-store");
      // the file is sealed, so anything left out is said here for the screen to show
      if (payload.skipped.length)
        reply
          .header("x-backup-skipped", encodeURIComponent(JSON.stringify(payload.skipped.slice(0, 50))))
          .header("access-control-expose-headers", "x-backup-skipped");
      return reply.send(sealed);
    },
  );

  /** Restore into an install that has nobody in it yet: the way back after a lost machine. */
  app.post(
    "/api/restore",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const any = await pool.query("SELECT 1 FROM users LIMIT 1");
      // an install that lets anyone sign up can take a household back in; the restore itself refuses a clash
      if (any.rowCount && config.REGISTRATION !== "open")
        throw new HttpError(
          409,
          "not_fresh",
          "This install already has people in it. Restore into a fresh install.",
        );
      let file: Buffer | null = null;
      let passphrase = "";
      for await (const part of request.parts({ limits: { fileSize: MAX_RESTORE_BYTES, files: 1 } })) {
        if (part.type === "file") file = await part.toBuffer();
        else if (part.fieldname === "passphrase") passphrase = String(part.value);
      }
      if (!file) throw badRequest("Choose the backup file");
      if (!passphrase) throw badRequest("Enter the passphrase you used when you made the backup");
      const payload = await openBackup(file, passphrase);

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await restoreBackup(client, payload, {
          cipher,
          blobs,
          allowIntoExisting: config.REGISTRATION === "open",
        });
        await client.query("COMMIT");
        // totals and holdings are derived: rebuild them from what was restored
        const { refreshHoldings } = await import("../investments-service.js");
        const accts = await pool.query<{ id: string; household_id: string }>(
          "SELECT DISTINCT account_id AS id, household_id FROM trades",
        );
        const today = new Date().toLocaleDateString("en-CA");
        for (const r of accts.rows) await refreshHoldings(pool, r.household_id, r.id, today);
        return reply.status(201).send({ restored: true, ...result });
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // ---------------------------------------------------------------- round-trip exports
  const csv = (rows: string[][]) => `﻿${Papa.unparse(rows)}`;
  const send = (
    reply: import("fastify").FastifyReply,
    name: string,
    body: string,
    type = "text/csv; charset=utf-8",
  ) =>
    reply
      .header("content-type", type)
      .header("content-disposition", `attachment; filename="${name}"`)
      .send(body);

  app.get("/api/export/accounts.csv", async (request, reply) => {
    const a = requireRole(request, "owner", "admin", "member", "viewer");
    const { rows } = await pool.query<{
      name: string;
      kind: string;
      currency: string;
      balance: string;
      institution: string;
      date: string;
    }>(
      `SELECT a.name, a.kind, trim(a.currency) AS currency, b.balance_minor::text AS balance, a.institution,
              to_char(a.opening_date,'YYYY-MM-DD') AS date
         FROM accounts a JOIN account_balances b ON b.account_id = a.id
        WHERE a.household_id = $1 AND ($2::uuid IS NULL OR a.id IS NULL OR a.id IN (SELECT visible_accounts($2::uuid))) ORDER BY a.name`,
      [a.householdId, a.userId],
    );
    await audit(pool, request, "export.accounts", "account", "", { rows: rows.length });
    return send(
      reply,
      `${stem}-accounts.csv`,
      csv([
        ["name", "type", "currency", "balance", "institution", "balance date"],
        ...rows.map((r) => [
          safeCell(r.name),
          r.kind,
          r.currency,
          toDecimalString(money(BigInt(r.balance), r.currency)),
          safeCell(r.institution),
          r.date,
        ]),
      ]),
    );
  });

  app.get("/api/export/categories.csv", async (request, reply) => {
    const a = requireRole(request, "owner", "admin", "member", "viewer");
    const { rows } = await pool.query<{ name: string; parent: string | null; kind: string; color: string }>(
      `SELECT c.name, p.name AS parent, c.kind, c.color FROM categories c LEFT JOIN categories p ON p.id = c.parent_id
        WHERE c.household_id = $1 ORDER BY c.kind, c.name`,
      [a.householdId],
    );
    return send(
      reply,
      `${stem}-categories.csv`,
      csv([
        ["name", "parent", "kind", "color"],
        ...rows.map((r) => [safeCell(r.name), safeCell(r.parent ?? ""), r.kind, r.color]),
      ]),
    );
  });

  app.get("/api/export/merchants.csv", async (request, reply) => {
    const a = requireRole(request, "owner", "admin", "member", "viewer");
    const { rows } = await pool.query<{ name: string; website_url: string; color: string }>(
      "SELECT name, website_url, color FROM merchants WHERE household_id = $1 ORDER BY name",
      [a.householdId],
    );
    return send(
      reply,
      `${stem}-merchants.csv`,
      csv([
        ["name", "website", "color"],
        ...rows.map((r) => [safeCell(r.name), safeCell(r.website_url), r.color]),
      ]),
    );
  });

  /** Rules by name, so a file works on another install where the ids are different. */
  app.get("/api/export/rules.csv", async (request, reply) => {
    const a = requireRole(request, "owner", "admin", "member", "viewer");
    const [rules, cats, merchants, tags, accounts] = await Promise.all([
      pool.query<{
        name: string;
        active: boolean;
        effective: string | null;
        stop: boolean;
        conditions: unknown;
        actions: unknown;
      }>(
        `SELECT name, active, to_char(effective_date,'YYYY-MM-DD') AS effective, stop_processing AS stop, conditions, actions
           FROM rules WHERE household_id = $1 ORDER BY priority, created_at`,
        [a.householdId],
      ),
      pool.query<{ id: string; name: string }>("SELECT id, name FROM categories WHERE household_id = $1", [
        a.householdId,
      ]),
      pool.query<{ id: string; name: string }>("SELECT id, name FROM merchants WHERE household_id = $1", [
        a.householdId,
      ]),
      pool.query<{ id: string; name: string }>("SELECT id, name FROM tags WHERE household_id = $1", [
        a.householdId,
      ]),
      pool.query<{ id: string; name: string }>("SELECT id, name FROM accounts WHERE household_id = $1", [
        a.householdId,
      ]),
    ]);
    const map = (r: { rows: { id: string; name: string }[] }) => new Map(r.rows.map((x) => [x.id, x.name]));
    const C = map(cats);
    const M = map(merchants);
    const T = map(tags);
    const A = map(accounts);
    const named = (c: Record<string, unknown>): Record<string, unknown> => {
      if (Array.isArray(c.items)) return { ...c, items: (c.items as Record<string, unknown>[]).map(named) };
      const src =
        c.field === "category"
          ? C
          : c.field === "merchant"
            ? M
            : c.field === "tag"
              ? T
              : c.field === "account"
                ? A
                : null;
      if (src && typeof c.value === "string" && src.has(c.value)) {
        const { value: _v, ...rest } = c;
        return { ...rest, valueName: src.get(c.value) };
      }
      return c;
    };
    const namedAction = (x: Record<string, unknown>): Record<string, unknown> => {
      if (x.type === "set_category") return { type: x.type, categoryName: C.get(String(x.categoryId)) ?? "" };
      if (x.type === "set_merchant") return { type: x.type, merchantName: M.get(String(x.merchantId)) ?? "" };
      if (x.type === "add_tags")
        return { type: x.type, tagNames: ((x.tagIds as string[]) ?? []).map((i) => T.get(i) ?? "") };
      return x;
    };
    return send(
      reply,
      `${stem}-rules.csv`,
      csv([
        ["name", "active", "effective date", "stop processing", "conditions", "actions"],
        ...rules.rows.map((r) => [
          safeCell(r.name),
          String(r.active),
          r.effective ?? "",
          String(r.stop),
          JSON.stringify(named(r.conditions as Record<string, unknown>)),
          JSON.stringify((r.actions as Record<string, unknown>[]).map(namedAction)),
        ]),
      ]),
    );
  });

  app.get("/api/export/trades.csv", async (request, reply) => {
    const a = requireRole(request, "owner", "admin", "member", "viewer");
    const { rows } = await pool.query<{
      d: string;
      account: string;
      ticker: string;
      qty: string;
      price: string;
      fee: string;
      cur: string;
    }>(
      `SELECT to_char(t.trade_date,'YYYY-MM-DD') AS d, a.name AS account, s.ticker, t.qty::text, t.price::text,
              t.fee_minor::text AS fee, trim(a.currency) AS cur
         FROM trades t JOIN accounts a ON a.id = t.account_id JOIN securities s ON s.id = t.security_id
        WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))) ORDER BY t.trade_date, t.created_at`,
      [a.householdId, a.userId],
    );
    return send(
      reply,
      `${stem}-trades.csv`,
      csv([
        ["date", "account", "ticker", "qty", "price", "fee", "side", "currency"],
        ...rows.map((r) => {
          const sell = r.qty.startsWith("-");
          return [
            r.d,
            safeCell(r.account),
            safeCell(r.ticker),
            r.qty.replace(/^-/, ""),
            r.price.replace(/\.?0+$/, ""),
            toDecimalString(money(BigInt(r.fee), r.cur)),
            sell ? "sell" : "buy",
            r.cur,
          ];
        }),
      ]),
    );
  });

  /** Transactions as QIF, one section per account: opens in Quicken, GnuCash, YNAB and most others. */
  app.get("/api/export/transactions.qif", async (request, reply) => {
    const a = requireRole(request, "owner", "admin", "member", "viewer");
    const { rows } = await pool.query<{
      account: string;
      kind: string;
      cur: string;
      d: string;
      amt: string;
      payee: string;
      memo: string;
      cat: string | null;
    }>(
      `SELECT a.name AS account, a.kind, trim(a.currency) AS cur, to_char(t.posted_on,'MM/DD/YYYY') AS d,
              t.amount_minor::text AS amt, t.payee, t.memo, c.name AS cat
         FROM transactions t JOIN accounts a ON a.id = t.account_id LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.household_id = $1 AND a.kind NOT IN ('investment','crypto','property','vehicle','other_asset','other_liability','other')
          AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))
        ORDER BY a.name, t.posted_on, t.id`,
      [a.householdId, a.userId],
    );
    const clean = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
    const out: string[] = ["!Option:AutoSwitch", "!Account"];
    const names = [...new Set(rows.map((r) => r.account))];
    for (const n of names) {
      const kind = rows.find((r) => r.account === n)?.kind;
      out.push(
        `N${clean(n)}`,
        `T${kind === "credit_card" ? "CCard" : kind === "cash" ? "Cash" : "Bank"}`,
        "^",
      );
    }
    out.push("!Clear:AutoSwitch");
    for (const n of names) {
      const mine = rows.filter((r) => r.account === n);
      const kind = mine[0]?.kind;
      out.push(
        "!Account",
        `N${clean(n)}`,
        `T${kind === "credit_card" ? "CCard" : kind === "cash" ? "Cash" : "Bank"}`,
        "^",
      );
      out.push(`!Type:${kind === "credit_card" ? "CCard" : kind === "cash" ? "Cash" : "Bank"}`);
      for (const r of mine) {
        out.push(`D${r.d}`, `T${toDecimalString(money(BigInt(r.amt), r.cur))}`);
        if (r.payee) out.push(`P${clean(r.payee)}`);
        if (r.memo) out.push(`M${clean(r.memo)}`);
        if (r.cat) out.push(`L${clean(r.cat)}`);
        out.push("^");
      }
    }
    await audit(pool, request, "export.qif", "transaction", "", { rows: rows.length });
    return send(
      reply,
      `${stem}-transactions.qif`,
      `${out.join("\r\n")}\r\n`,
      "application/x-qif; charset=utf-8",
    );
  });
}

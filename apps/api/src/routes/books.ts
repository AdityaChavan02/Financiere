/**
 * Business books: businesses, chart of accounts, parties, invoices and bills, payments, manual journal,
 * period close, and the standard reports. Posting rules live in books/ledger.ts and in the database.
 *
 * Roles: owners/admins may close the books, void documents and post manual journals. Members may
 * create invoices, bills and payments. Viewers read.
 */
import { computeInvoice, IsoDateString, MinorString, todayIn, Uuid } from "@financer/core";
import type { FastifyInstance, FastifyReply } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { requireAuth, requireRole, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { nextCounter, type PostLine, postEntry, reverseEntry, seedChart } from "../books/ledger.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, HttpError, notFound } from "../errors.js";
import { safeCell } from "./export.js";

const BusinessInput = z.object({
  name: z.string().trim().min(1).max(100),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/, "That is not a valid GSTIN")
    .or(z.literal(""))
    .default(""),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "That is not a valid PAN")
    .or(z.literal(""))
    .default(""),
  stateCode: z
    .string()
    .regex(/^([0-9]{2})?$/)
    .default(""),
  booksStart: IsoDateString,
});

const PartyInput = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(["customer", "supplier"]),
  gstin: z.string().trim().toUpperCase().max(15).default(""),
  stateCode: z
    .string()
    .regex(/^([0-9]{2})?$/)
    .default(""),
  email: z.string().trim().max(254).default(""),
  phone: z.string().trim().max(20).default(""),
});

const InvoiceInput = z.object({
  kind: z.enum(["sale", "purchase"]),
  partyId: Uuid,
  issueOn: IsoDateString,
  dueOn: IsoDateString,
  interstate: z.boolean().default(false),
  supplierRef: z.string().trim().max(60).default(""),
  expenseAccountId: Uuid.nullable().default(null),
  notes: z.string().trim().max(1000).default(""),
  lines: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(200),
        hsn: z.string().trim().max(10).default(""),
        quantityMilli: z.string().regex(/^\d{1,12}$/),
        unitPriceMinor: MinorString,
        taxRateBp: z.number().int().min(0).max(10000),
      }),
    )
    .min(1)
    .max(100),
});

const PaymentInput = z.object({
  paidOn: IsoDateString,
  amountMinor: MinorString,
  accountId: Uuid,
  reference: z.string().trim().max(100).default(""),
});

const JournalInput = z.object({
  date: IsoDateString,
  memo: z.string().trim().min(1).max(300),
  lines: z
    .array(
      z.object({
        accountId: Uuid,
        debitMinor: MinorString.default("0"),
        creditMinor: MinorString.default("0"),
        memo: z.string().max(200).default(""),
      }),
    )
    .min(2)
    .max(100),
});

interface AccountRow {
  id: string;
  code: string;
  name: string;
  type: string;
  system_key: string | null;
  active: boolean;
}

export async function bookRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  /** Load a business the caller's household owns, or 404. */
  async function business(request: Parameters<typeof requireAuth>[0], id: string) {
    const a = requireAuth(request);
    const { rows } = await pool.query<{
      id: string;
      name: string;
      lock_through: string | null;
      books_start: string;
      currency: string;
      gstin: string;
      archived: boolean;
      state_code: string;
    }>(
      `SELECT id, name, to_char(lock_through,'YYYY-MM-DD') AS lock_through, to_char(books_start,'YYYY-MM-DD') AS books_start,
              trim(currency) AS currency, gstin, archived, state_code
         FROM businesses WHERE id = $1 AND household_id = $2`,
      [Uuid.parse(id), a.householdId],
    );
    const b = rows[0];
    if (!b) throw notFound("Business not found");
    return b;
  }

  async function systemAccount(
    db: pg.Pool | pg.PoolClient,
    businessId: string,
    key: string,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      "SELECT id FROM ledger_accounts WHERE business_id = $1 AND system_key = $2 ORDER BY code LIMIT 1",
      [businessId, key],
    );
    const id = rows[0]?.id;
    if (!id) throw badRequest(`The chart of accounts has no “${key}” account`);
    return id;
  }

  /** Translate the database's ledger rules into messages a person can act on. */
  function ledgerError(err: unknown): never {
    const e = err as { code?: string; message?: string };
    if (e.code === "P0001" && e.message) {
      if (/closed through/.test(e.message))
        throw conflict(e.message.replace(/^.*the books are closed/, "The books are closed"));
      throw conflict("That change is not allowed on posted accounting records");
    }
    throw err;
  }

  // ------------------------------------------------------------------ businesses
  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT id, name, gstin, pan, state_code, trim(currency) AS currency, to_char(books_start,'YYYY-MM-DD') AS books_start,
              to_char(lock_through,'YYYY-MM-DD') AS lock_through, archived
         FROM businesses WHERE household_id = $1 ORDER BY archived, name`,
      [a.householdId],
    );
    return {
      businesses: rows.map((r) => ({
        id: r.id,
        name: r.name,
        gstin: r.gstin,
        pan: r.pan,
        stateCode: r.state_code,
        currency: r.currency,
        booksStart: r.books_start,
        lockThrough: r.lock_through,
        archived: r.archived,
      })),
    };
  });

  app.post("/", async (request, reply) => {
    const a = requireRole(request, "owner", "admin");
    const input = BusinessInput.parse(request.body);
    const id = await withTransaction(pool, async (db) => {
      const r = await db.query<{ id: string }>(
        `INSERT INTO businesses (household_id, name, gstin, pan, state_code, currency, books_start)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [a.householdId, input.name, input.gstin, input.pan, input.stateCode, a.currency, input.booksStart],
      );
      const bid = r.rows[0]?.id as string;
      await seedChart(db, bid);
      return bid;
    });
    await audit(pool, request, "business.create", "business", id);
    return reply.status(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireRole(request, "owner", "admin");
    const b = await business(request, request.params.id);
    const patch = BusinessInput.partial()
      .extend({ lockThrough: IsoDateString.nullable().optional(), archived: z.boolean().optional() })
      .parse(request.body);
    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    if (patch.name !== undefined) push("name", patch.name);
    if (patch.gstin !== undefined) push("gstin", patch.gstin);
    if (patch.pan !== undefined) push("pan", patch.pan);
    if (patch.stateCode !== undefined) push("state_code", patch.stateCode);
    if (patch.archived !== undefined) push("archived", patch.archived);
    if (patch.lockThrough !== undefined) {
      if (patch.lockThrough !== null && patch.lockThrough < b.books_start)
        throw badRequest("The lock date cannot be before the books start");
      push("lock_through", patch.lockThrough);
    }
    if (sets.length === 0) return { ok: true };
    params.push(b.id);
    await pool.query(`UPDATE businesses SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
    await audit(
      pool,
      request,
      patch.lockThrough !== undefined ? "books.lock" : "business.update",
      "business",
      b.id,
      { ...patch, by: a.userId },
    );
    return { ok: true };
  });

  // ------------------------------------------------------------------ accounts and parties
  app.get<{ Params: { id: string } }>("/:id/accounts", async (request) => {
    const b = await business(request, request.params.id);
    const { rows } = await pool.query<AccountRow>(
      "SELECT id, code, name, type, system_key, active FROM ledger_accounts WHERE business_id = $1 ORDER BY code",
      [b.id],
    );
    return {
      accounts: rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        type: r.type,
        systemKey: r.system_key,
        active: r.active,
      })),
    };
  });

  app.post<{ Params: { id: string } }>("/:id/accounts", async (request, reply) => {
    requireRole(request, "owner", "admin");
    const b = await business(request, request.params.id);
    const input = z
      .object({
        code: z
          .string()
          .trim()
          .regex(/^[0-9A-Za-z.-]{1,12}$/),
        name: z.string().trim().min(1).max(80),
        type: z.enum(["asset", "liability", "equity", "income", "expense"]),
      })
      .parse(request.body);
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO ledger_accounts (business_id, code, name, type, system_key) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [
        b.id,
        input.code,
        input.name,
        input.type,
        input.type === "asset" && /bank/i.test(input.name) ? "bank" : null,
      ],
    );
    await audit(pool, request, "ledger_account.create", "ledger_account", rows[0]?.id ?? "");
    return reply.status(201).send({ id: rows[0]?.id });
  });

  app.get<{ Params: { id: string } }>("/:id/parties", async (request) => {
    const b = await business(request, request.params.id);
    const { rows } = await pool.query(
      `SELECT p.id, p.name, p.kind, p.gstin, p.state_code, p.email, p.phone,
              COALESCE((SELECT sum(i.total_minor - i.paid_minor) FROM invoices i WHERE i.party_id = p.id AND i.status = 'posted'), 0)::text AS outstanding
         FROM parties p WHERE p.business_id = $1 ORDER BY p.kind, lower(p.name)`,
      [b.id],
    );
    return {
      parties: rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        gstin: r.gstin,
        stateCode: r.state_code,
        email: r.email,
        phone: r.phone,
        outstandingMinor: r.outstanding,
      })),
    };
  });

  app.post<{ Params: { id: string } }>("/:id/parties", async (request, reply) => {
    requireWriter(request);
    const b = await business(request, request.params.id);
    const input = PartyInput.parse(request.body);
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO parties (business_id, name, kind, gstin, state_code, email, phone) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [b.id, input.name, input.kind, input.gstin, input.stateCode, input.email, input.phone],
    );
    return reply.status(201).send({ id: rows[0]?.id });
  });

  // ------------------------------------------------------------------ invoices and bills
  app.get<{ Params: { id: string } }>("/:id/invoices", async (request) => {
    const b = await business(request, request.params.id);
    const q = z
      .object({ kind: z.enum(["sale", "purchase"]).optional(), open: z.enum(["1"]).optional() })
      .parse(request.query);
    const params: unknown[] = [b.id];
    const where = ["i.business_id = $1"];
    if (q.kind) {
      params.push(q.kind);
      where.push(`i.kind = $${params.length}`);
    }
    if (q.open) where.push("i.status = 'posted' AND i.paid_minor < i.total_minor");
    const { rows } = await pool.query(
      `SELECT i.id, i.kind, i.number, i.supplier_ref, i.status, p.name AS party, i.party_id,
              to_char(i.issue_on,'YYYY-MM-DD') AS issue_on, to_char(i.due_on,'YYYY-MM-DD') AS due_on,
              i.subtotal_minor::text, i.tax_minor::text, i.total_minor::text, i.paid_minor::text
         FROM invoices i JOIN parties p ON p.id = i.party_id
        WHERE ${where.join(" AND ")} ORDER BY i.issue_on DESC, i.number DESC LIMIT 500`,
      params,
    );
    return {
      invoices: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        number: r.number,
        supplierRef: r.supplier_ref,
        status: r.status,
        party: r.party,
        partyId: r.party_id,
        issueOn: r.issue_on,
        dueOn: r.due_on,
        subtotalMinor: r.subtotal_minor,
        taxMinor: r.tax_minor,
        totalMinor: r.total_minor,
        paidMinor: r.paid_minor,
      })),
    };
  });

  app.get<{ Params: { id: string; invoiceId: string } }>("/:id/invoices/:invoiceId", async (request) => {
    const b = await business(request, request.params.id);
    const inv = await pool.query(
      `SELECT i.*, p.name AS party, to_char(i.issue_on,'YYYY-MM-DD') AS issue_on_s, to_char(i.due_on,'YYYY-MM-DD') AS due_on_s
         FROM invoices i JOIN parties p ON p.id = i.party_id WHERE i.id = $1 AND i.business_id = $2`,
      [Uuid.parse(request.params.invoiceId), b.id],
    );
    const r = inv.rows[0];
    if (!r) throw notFound("Invoice not found");
    const lines = await pool.query(
      "SELECT description, hsn, quantity_milli::text, unit_price_minor::text, tax_rate_bp, amount_minor::text, tax_minor::text FROM invoice_lines WHERE invoice_id = $1 ORDER BY position",
      [r.id],
    );
    const pays = await pool.query(
      "SELECT id, to_char(paid_on,'YYYY-MM-DD') AS paid_on, amount_minor::text, reference FROM payments WHERE invoice_id = $1 ORDER BY paid_on, created_at",
      [r.id],
    );
    return {
      invoice: {
        id: r.id,
        kind: r.kind,
        number: r.number,
        supplierRef: r.supplier_ref,
        status: r.status,
        party: r.party,
        partyId: r.party_id,
        issueOn: r.issue_on_s,
        dueOn: r.due_on_s,
        interstate: r.interstate,
        notes: r.notes,
        subtotalMinor: String(r.subtotal_minor),
        taxMinor: String(r.tax_minor),
        totalMinor: String(r.total_minor),
        paidMinor: String(r.paid_minor),
      },
      lines: lines.rows.map((l) => ({
        description: l.description,
        hsn: l.hsn,
        quantityMilli: l.quantity_milli,
        unitPriceMinor: l.unit_price_minor,
        taxRateBp: l.tax_rate_bp,
        amountMinor: l.amount_minor,
        taxMinor: l.tax_minor,
      })),
      payments: pays.rows.map((p) => ({
        id: p.id,
        paidOn: p.paid_on,
        amountMinor: p.amount_minor,
        reference: p.reference,
      })),
    };
  });

  app.post<{ Params: { id: string } }>("/:id/invoices", async (request, reply) => {
    const a = requireWriter(request);
    const b = await business(request, request.params.id);
    if (b.archived) throw badRequest("This business is archived");
    const input = InvoiceInput.parse(request.body);
    if (input.issueOn < b.books_start) throw badRequest("The date is before the books start");
    if (input.dueOn < input.issueOn) throw badRequest("The due date cannot be before the invoice date");
    const party = await pool.query<{ kind: string }>(
      "SELECT kind FROM parties WHERE id = $1 AND business_id = $2",
      [input.partyId, b.id],
    );
    const expected = input.kind === "sale" ? "customer" : "supplier";
    if (party.rows[0]?.kind !== expected) throw badRequest(`Choose a ${expected}`);

    const totals = computeInvoice(
      input.lines.map((l) => ({
        description: l.description,
        hsn: l.hsn,
        quantityMilli: BigInt(l.quantityMilli),
        unitPriceMinor: BigInt(l.unitPriceMinor),
        taxRateBp: l.taxRateBp,
      })),
      input.interstate,
    );
    if (totals.totalMinor <= 0n) throw badRequest("An invoice needs a total greater than zero");

    try {
      const result = await withTransaction(pool, async (db) => {
        const receivable = await systemAccount(db, b.id, "receivable");
        const payable = await systemAccount(db, b.id, "payable");
        const salesAcc = await systemAccount(db, b.id, "sales");
        const outTax = await systemAccount(db, b.id, "gst_output");
        const inTax = await systemAccount(db, b.id, "gst_input");
        let costAccount = input.expenseAccountId;
        if (input.kind === "purchase") {
          costAccount ??= await systemAccount(db, b.id, "purchases");
          const ok = await db.query(
            "SELECT 1 FROM ledger_accounts WHERE id = $1 AND business_id = $2 AND type IN ('expense','asset')",
            [costAccount, b.id],
          );
          if (!ok.rowCount) throw badRequest("Choose an expense or asset account for this bill");
        }

        const counter = input.kind === "sale" ? "sale" : "purchase";
        const n = await nextCounter(db, b.id, counter);
        const number = `${input.kind === "sale" ? "INV" : "BILL"}-${String(n).padStart(4, "0")}`;
        const inv = await db.query<{ id: string }>(
          `INSERT INTO invoices (business_id, kind, number, supplier_ref, party_id, issue_on, due_on, interstate, subtotal_minor, tax_minor, total_minor,
                                 notes, expense_account_id, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
          [
            b.id,
            input.kind,
            number,
            input.supplierRef,
            input.partyId,
            input.issueOn,
            input.dueOn,
            input.interstate,
            totals.subtotalMinor.toString(),
            totals.taxMinor.toString(),
            totals.totalMinor.toString(),
            input.notes,
            costAccount,
            a.userId,
          ],
        );
        const invoiceId = inv.rows[0]?.id as string;
        await db.query(
          `INSERT INTO invoice_lines (invoice_id, position, description, hsn, quantity_milli, unit_price_minor, tax_rate_bp, amount_minor, tax_minor)
           SELECT $1, ord, d, h, q::bigint, u::bigint, r, a::bigint, t::bigint
             FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::text[], $8::text[]) WITH ORDINALITY AS x(d, h, q, u, r, a, t, ord)`,
          [
            invoiceId,
            totals.lines.map((l) => l.description),
            totals.lines.map((l) => l.hsn ?? ""),
            totals.lines.map((l) => l.quantityMilli.toString()),
            totals.lines.map((l) => l.unitPriceMinor.toString()),
            totals.lines.map((l) => l.taxRateBp),
            totals.lines.map((l) => l.amountMinor.toString()),
            totals.lines.map((l) => l.taxMinor.toString()),
          ],
        );
        const lines: PostLine[] =
          input.kind === "sale"
            ? [
                { accountId: receivable, debitMinor: totals.totalMinor, partyId: input.partyId },
                { accountId: salesAcc, creditMinor: totals.subtotalMinor },
                { accountId: outTax, creditMinor: totals.taxMinor },
              ]
            : [
                { accountId: costAccount as string, debitMinor: totals.subtotalMinor },
                { accountId: inTax, debitMinor: totals.taxMinor },
                { accountId: payable, creditMinor: totals.totalMinor, partyId: input.partyId },
              ];
        const entryId = await postEntry(db, {
          businessId: b.id,
          date: input.issueOn,
          memo: `${input.kind === "sale" ? "Invoice" : "Bill"} ${number}`,
          sourceType: "invoice",
          sourceId: invoiceId,
          userId: a.userId,
          lines,
        });
        await db.query("UPDATE invoices SET journal_entry_id = $1 WHERE id = $2", [entryId, invoiceId]);
        return { invoiceId, number };
      });
      await audit(pool, request, "invoice.create", "invoice", result.invoiceId, { number: result.number });
      return reply.status(201).send(result);
    } catch (err) {
      ledgerError(err);
    }
  });

  app.post<{ Params: { id: string; invoiceId: string } }>(
    "/:id/invoices/:invoiceId/payments",
    async (request, reply) => {
      const a = requireWriter(request);
      const b = await business(request, request.params.id);
      const input = PaymentInput.parse(request.body);
      const amount = BigInt(input.amountMinor);
      if (amount <= 0n) throw badRequest("Enter an amount greater than zero");
      if (input.paidOn < b.books_start) throw badRequest("The date is before the books start");
      try {
        const paymentId = await withTransaction(pool, async (db) => {
          const inv = await db.query<{
            id: string;
            kind: string;
            status: string;
            total_minor: string;
            paid_minor: string;
            party_id: string;
            number: string;
          }>(
            "SELECT id, kind, status, total_minor::text, paid_minor::text, party_id, number FROM invoices WHERE id = $1 AND business_id = $2 FOR UPDATE",
            [Uuid.parse(request.params.invoiceId), b.id],
          );
          const i = inv.rows[0];
          if (!i) throw notFound("Invoice not found");
          if (i.status !== "posted") throw conflict("This document is void");
          const outstanding = BigInt(i.total_minor) - BigInt(i.paid_minor);
          if (amount > outstanding) throw badRequest(`Only ${outstanding} (minor units) is still due`);
          const acct = await db.query(
            "SELECT 1 FROM ledger_accounts WHERE id = $1 AND business_id = $2 AND type = 'asset' AND active",
            [input.accountId, b.id],
          );
          if (!acct.rowCount) throw badRequest("Choose a bank or cash account");
          const control = await systemAccount(db, b.id, i.kind === "sale" ? "receivable" : "payable");
          const lines: PostLine[] =
            i.kind === "sale"
              ? [
                  { accountId: input.accountId, debitMinor: amount },
                  { accountId: control, creditMinor: amount, partyId: i.party_id },
                ]
              : [
                  { accountId: control, debitMinor: amount, partyId: i.party_id },
                  { accountId: input.accountId, creditMinor: amount },
                ];
          const pid = (await db.query<{ id: string }>("SELECT gen_random_uuid() AS id")).rows[0]
            ?.id as string;
          const entryId = await postEntry(db, {
            businessId: b.id,
            date: input.paidOn,
            memo: `${i.kind === "sale" ? "Receipt" : "Payment"} for ${i.number}`,
            sourceType: "payment",
            sourceId: pid,
            userId: a.userId,
            lines,
          });
          await db.query(
            `INSERT INTO payments (id, business_id, invoice_id, paid_on, amount_minor, account_id, reference, journal_entry_id, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [
              pid,
              b.id,
              i.id,
              input.paidOn,
              amount.toString(),
              input.accountId,
              input.reference,
              entryId,
              a.userId,
            ],
          );
          await db.query("UPDATE invoices SET paid_minor = paid_minor + $1 WHERE id = $2", [
            amount.toString(),
            i.id,
          ]);
          return pid;
        });
        await audit(pool, request, "payment.create", "payment", paymentId);
        return reply.status(201).send({ id: paymentId });
      } catch (err) {
        ledgerError(err);
      }
    },
  );

  /** Void: reverse the invoice's entry (and refuse while payments exist: remove those first). Admin only. */
  app.post<{ Params: { id: string; invoiceId: string } }>(
    "/:id/invoices/:invoiceId/void",
    async (request) => {
      const a = requireRole(request, "owner", "admin");
      const b = await business(request, request.params.id);
      const date =
        z.object({ date: IsoDateString.optional() }).parse(request.body ?? {}).date ??
        todayIn(a.settings.timezone);
      try {
        await withTransaction(pool, async (db) => {
          const inv = await db.query<{
            id: string;
            status: string;
            paid_minor: string;
            journal_entry_id: string;
            number: string;
          }>(
            "SELECT id, status, paid_minor::text, journal_entry_id, number FROM invoices WHERE id = $1 AND business_id = $2 FOR UPDATE",
            [Uuid.parse(request.params.invoiceId), b.id],
          );
          const i = inv.rows[0];
          if (!i) throw notFound("Invoice not found");
          if (i.status === "void") throw conflict("Already void");
          if (BigInt(i.paid_minor) > 0n)
            throw conflict("This has payments. Remove the payments first, then void it.");
          const rev = await reverseEntry(db, b.id, i.journal_entry_id, date, a.userId, `Void ${i.number}`);
          await db.query("UPDATE invoices SET status = 'void', void_entry_id = $1 WHERE id = $2", [
            rev,
            i.id,
          ]);
        });
        await audit(pool, request, "invoice.void", "invoice", request.params.invoiceId);
        return { ok: true };
      } catch (err) {
        ledgerError(err);
      }
    },
  );

  /** Remove a payment by reversing its entry. */
  app.delete<{ Params: { id: string; paymentId: string } }>("/:id/payments/:paymentId", async (request) => {
    const a = requireRole(request, "owner", "admin");
    const b = await business(request, request.params.id);
    const date = todayIn(a.settings.timezone);
    try {
      await withTransaction(pool, async (db) => {
        const p = await db.query<{
          id: string;
          invoice_id: string;
          amount_minor: string;
          journal_entry_id: string;
        }>(
          "SELECT id, invoice_id, amount_minor::text, journal_entry_id FROM payments WHERE id = $1 AND business_id = $2 FOR UPDATE",
          [Uuid.parse(request.params.paymentId), b.id],
        );
        const row = p.rows[0];
        if (!row) throw notFound("Payment not found");
        const already = await db.query("SELECT 1 FROM journal_entries WHERE reverses_id = $1", [
          row.journal_entry_id,
        ]);
        if (already.rowCount) throw conflict("Already removed");
        await reverseEntry(db, b.id, row.journal_entry_id, date, a.userId, "Payment removed");
        await db.query("UPDATE invoices SET paid_minor = paid_minor - $1 WHERE id = $2", [
          row.amount_minor,
          row.invoice_id,
        ]);
        await db.query("DELETE FROM payments WHERE id = $1", [row.id]);
      });
      await audit(pool, request, "payment.remove", "payment", request.params.paymentId);
      return { ok: true };
    } catch (err) {
      ledgerError(err);
    }
  });

  // ------------------------------------------------------------------ manual journal
  app.post<{ Params: { id: string } }>("/:id/journal", async (request, reply) => {
    const a = requireRole(request, "owner", "admin");
    const b = await business(request, request.params.id);
    const input = JournalInput.parse(request.body);
    if (input.date < b.books_start) throw badRequest("The date is before the books start");
    const ids = [...new Set(input.lines.map((l) => l.accountId))];
    const found = await pool.query(
      "SELECT 1 FROM ledger_accounts WHERE business_id = $1 AND id = ANY($2::uuid[]) AND active",
      [b.id, ids],
    );
    if (found.rowCount !== ids.length) throw badRequest("One of those accounts does not exist");
    try {
      const id = await withTransaction(pool, (db) =>
        postEntry(db, {
          businessId: b.id,
          date: input.date,
          memo: input.memo,
          sourceType: "manual",
          userId: a.userId,
          lines: input.lines.map((l) => ({
            accountId: l.accountId,
            debitMinor: BigInt(l.debitMinor),
            creditMinor: BigInt(l.creditMinor),
            memo: l.memo,
          })),
        }),
      );
      await audit(pool, request, "journal.post", "journal_entry", id);
      return reply.status(201).send({ id });
    } catch (err) {
      ledgerError(err);
    }
  });

  app.get<{ Params: { id: string } }>("/:id/journal", async (request) => {
    const b = await business(request, request.params.id);
    const q = z
      .object({
        from: IsoDateString.optional(),
        to: IsoDateString.optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(request.query);
    const params: unknown[] = [b.id];
    const where = ["e.business_id = $1"];
    if (q.from) {
      params.push(q.from);
      where.push(`e.entry_date >= $${params.length}`);
    }
    if (q.to) {
      params.push(q.to);
      where.push(`e.entry_date <= $${params.length}`);
    }
    params.push(q.limit);
    const { rows } = await pool.query(
      `SELECT e.id, e.entry_no, to_char(e.entry_date,'YYYY-MM-DD') AS entry_date, e.memo, e.source_type, e.reverses_id,
              (SELECT json_agg(json_build_object('account', a.code || ' ' || a.name, 'debit', l.debit_minor::text, 'credit', l.credit_minor::text) ORDER BY l.debit_minor DESC, a.code)
                 FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id WHERE l.entry_id = e.id) AS lines
         FROM journal_entries e WHERE ${where.join(" AND ")} ORDER BY e.entry_date DESC, e.entry_no DESC LIMIT $${params.length}`,
      params,
    );
    return {
      entries: rows.map((r) => ({
        id: r.id,
        no: Number(r.entry_no),
        date: r.entry_date,
        memo: r.memo,
        sourceType: r.source_type,
        reversesId: r.reverses_id,
        lines: r.lines,
      })),
    };
  });

  // ------------------------------------------------------------------ reports
  const AsOf = z.object({ asOf: IsoDateString.optional(), format: z.enum(["json", "csv"]).default("json") });
  const Period = z.object({
    from: IsoDateString,
    to: IsoDateString,
    format: z.enum(["json", "csv"]).default("json"),
  });

  function csv(reply: FastifyReply, name: string, header: string[], rows: string[][]) {
    const esc = (v: string) => `"${safeCell(v).replace(/"/g, '""')}"`;
    const body = `﻿${[header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n")}`;
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="${name}.csv"`)
      .send(body);
  }

  app.get<{ Params: { id: string } }>("/:id/reports/trial-balance", async (request, reply) => {
    const a = requireAuth(request);
    const b = await business(request, request.params.id);
    const q = AsOf.parse(request.query);
    const asOf = q.asOf ?? todayIn(a.settings.timezone);
    const { rows } = await pool.query<{
      code: string;
      name: string;
      type: string;
      debit: string;
      credit: string;
    }>(
      `SELECT a.code, a.name, a.type, COALESCE(sum(l.debit_minor),0)::text AS debit, COALESCE(sum(l.credit_minor),0)::text AS credit
         FROM ledger_accounts a LEFT JOIN journal_lines l ON l.account_id = a.id AND l.entry_date <= $2
        WHERE a.business_id = $1 GROUP BY a.id ORDER BY a.code`,
      [b.id, asOf],
    );
    const lines = rows.map((r) => {
      const net = BigInt(r.debit) - BigInt(r.credit);
      return {
        code: r.code,
        name: r.name,
        type: r.type,
        debitMinor: (net > 0n ? net : 0n).toString(),
        creditMinor: (net < 0n ? -net : 0n).toString(),
      };
    });
    const dr = lines.reduce((s, l) => s + BigInt(l.debitMinor), 0n);
    const cr = lines.reduce((s, l) => s + BigInt(l.creditMinor), 0n);
    if (q.format === "csv")
      return csv(
        reply,
        `trial-balance-${asOf}`,
        ["Code", "Account", "Debit", "Credit"],
        lines.map((l) => [l.code, l.name, l.debitMinor, l.creditMinor]),
      );
    return {
      asOf,
      lines,
      totalDebitMinor: dr.toString(),
      totalCreditMinor: cr.toString(),
      balanced: dr === cr,
    };
  });

  app.get<{ Params: { id: string } }>("/:id/reports/profit-loss", async (request, reply) => {
    const b = await business(request, request.params.id);
    const q = Period.parse(request.query);
    const { rows } = await pool.query<{
      code: string;
      name: string;
      type: string;
      debit: string;
      credit: string;
    }>(
      `SELECT a.code, a.name, a.type, COALESCE(sum(l.debit_minor),0)::text AS debit, COALESCE(sum(l.credit_minor),0)::text AS credit
         FROM ledger_accounts a JOIN journal_lines l ON l.account_id = a.id AND l.entry_date BETWEEN $2 AND $3
        WHERE a.business_id = $1 AND a.type IN ('income','expense') GROUP BY a.id ORDER BY a.code`,
      [b.id, q.from, q.to],
    );
    const income = rows
      .filter((r) => r.type === "income")
      .map((r) => ({
        code: r.code,
        name: r.name,
        amountMinor: (BigInt(r.credit) - BigInt(r.debit)).toString(),
      }));
    const expense = rows
      .filter((r) => r.type === "expense")
      .map((r) => ({
        code: r.code,
        name: r.name,
        amountMinor: (BigInt(r.debit) - BigInt(r.credit)).toString(),
      }));
    const ti = income.reduce((s, r) => s + BigInt(r.amountMinor), 0n);
    const te = expense.reduce((s, r) => s + BigInt(r.amountMinor), 0n);
    if (q.format === "csv") {
      return csv(
        reply,
        `profit-loss-${q.from}-${q.to}`,
        ["Section", "Code", "Account", "Amount"],
        [
          ...income.map((r) => ["Income", r.code, r.name, r.amountMinor]),
          ...expense.map((r) => ["Expense", r.code, r.name, r.amountMinor]),
          ["Net profit", "", "", (ti - te).toString()],
        ],
      );
    }
    return {
      from: q.from,
      to: q.to,
      income,
      expense,
      totalIncomeMinor: ti.toString(),
      totalExpenseMinor: te.toString(),
      netMinor: (ti - te).toString(),
    };
  });

  app.get<{ Params: { id: string } }>("/:id/reports/balance-sheet", async (request, reply) => {
    const a = requireAuth(request);
    const b = await business(request, request.params.id);
    const q = AsOf.parse(request.query);
    const asOf = q.asOf ?? todayIn(a.settings.timezone);
    const { rows } = await pool.query<{
      code: string;
      name: string;
      type: string;
      debit: string;
      credit: string;
    }>(
      `SELECT a.code, a.name, a.type, COALESCE(sum(l.debit_minor),0)::text AS debit, COALESCE(sum(l.credit_minor),0)::text AS credit
         FROM ledger_accounts a LEFT JOIN journal_lines l ON l.account_id = a.id AND l.entry_date <= $2
        WHERE a.business_id = $1 GROUP BY a.id ORDER BY a.code`,
      [b.id, asOf],
    );
    const pick = (type: string, sign: 1n | -1n) =>
      rows
        .filter((r) => r.type === type)
        .map((r) => ({
          code: r.code,
          name: r.name,
          amountMinor: (sign * (BigInt(r.debit) - BigInt(r.credit))).toString(),
        }))
        .filter((r) => r.amountMinor !== "0");
    const assets = pick("asset", 1n);
    const liabilities = pick("liability", -1n);
    const equity = pick("equity", -1n);
    const earnings = rows
      .filter((r) => r.type === "income" || r.type === "expense")
      // profit = income (credit - debit) less expense (debit - credit) = sum of (credit - debit) over both
      .reduce((s, r) => s + (BigInt(r.credit) - BigInt(r.debit)), 0n);
    const sum = (a: { amountMinor: string }[]) => a.reduce((s, r) => s + BigInt(r.amountMinor), 0n);
    const totalAssets = sum(assets);
    const totalLE = sum(liabilities) + sum(equity) + earnings;
    if (q.format === "csv") {
      return csv(
        reply,
        `balance-sheet-${asOf}`,
        ["Section", "Code", "Account", "Amount"],
        [
          ...assets.map((r) => ["Assets", r.code, r.name, r.amountMinor]),
          ...liabilities.map((r) => ["Liabilities", r.code, r.name, r.amountMinor]),
          ...equity.map((r) => ["Equity", r.code, r.name, r.amountMinor]),
          ["Equity", "", "Profit for the period to date", earnings.toString()],
        ],
      );
    }
    return {
      asOf,
      assets,
      liabilities,
      equity,
      currentEarningsMinor: earnings.toString(),
      totalAssetsMinor: totalAssets.toString(),
      totalLiabilitiesAndEquityMinor: totalLE.toString(),
      balanced: totalAssets === totalLE,
    };
  });

  app.get<{ Params: { id: string } }>("/:id/reports/receivables", async (request) => {
    const a = requireAuth(request);
    const b = await business(request, request.params.id);
    const q = z
      .object({ kind: z.enum(["sale", "purchase"]).default("sale"), asOf: IsoDateString.optional() })
      .parse(request.query);
    const asOf = q.asOf ?? todayIn(a.settings.timezone);
    const { rows } = await pool.query<{
      party: string;
      party_id: string;
      b0: string;
      b30: string;
      b60: string;
      b90: string;
      total: string;
    }>(
      `SELECT p.name AS party, p.id AS party_id,
              COALESCE(sum(i.total_minor - i.paid_minor) FILTER (WHERE $3::date - i.due_on <= 0), 0)::text AS b0,
              COALESCE(sum(i.total_minor - i.paid_minor) FILTER (WHERE $3::date - i.due_on BETWEEN 1 AND 30), 0)::text AS b30,
              COALESCE(sum(i.total_minor - i.paid_minor) FILTER (WHERE $3::date - i.due_on BETWEEN 31 AND 60), 0)::text AS b60,
              COALESCE(sum(i.total_minor - i.paid_minor) FILTER (WHERE $3::date - i.due_on > 60), 0)::text AS b90,
              sum(i.total_minor - i.paid_minor)::text AS total
         FROM invoices i JOIN parties p ON p.id = i.party_id
        WHERE i.business_id = $1 AND i.kind = $2 AND i.status = 'posted' AND i.paid_minor < i.total_minor AND i.issue_on <= $3
        GROUP BY p.id ORDER BY sum(i.total_minor - i.paid_minor) DESC`,
      [b.id, q.kind, asOf],
    );
    return {
      asOf,
      kind: q.kind,
      rows: rows.map((r) => ({
        party: r.party,
        partyId: r.party_id,
        currentMinor: r.b0,
        days1to30Minor: r.b30,
        days31to60Minor: r.b60,
        over60Minor: r.b90,
        totalMinor: r.total,
      })),
    };
  });

  app.get<{ Params: { id: string } }>("/:id/reports/gst", async (request, reply) => {
    const b = await business(request, request.params.id);
    const q = Period.parse(request.query);
    const { rows } = await pool.query<{
      kind: string;
      rate: number;
      taxable: string;
      tax: string;
      docs: string;
    }>(
      `SELECT i.kind, l.tax_rate_bp AS rate, sum(l.amount_minor)::text AS taxable, sum(l.tax_minor)::text AS tax, count(DISTINCT i.id)::text AS docs
         FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE i.business_id = $1 AND i.status = 'posted' AND i.issue_on BETWEEN $2 AND $3
        GROUP BY i.kind, l.tax_rate_bp ORDER BY i.kind, l.tax_rate_bp`,
      [b.id, q.from, q.to],
    );
    const out = rows
      .filter((r) => r.kind === "sale")
      .map((r) => ({ rateBp: r.rate, taxableMinor: r.taxable, taxMinor: r.tax, documents: Number(r.docs) }));
    const inn = rows
      .filter((r) => r.kind === "purchase")
      .map((r) => ({ rateBp: r.rate, taxableMinor: r.taxable, taxMinor: r.tax, documents: Number(r.docs) }));
    const sum = (a: { taxMinor: string }[]) => a.reduce((s, r) => s + BigInt(r.taxMinor), 0n);
    if (q.format === "csv") {
      return csv(
        reply,
        `gst-${q.from}-${q.to}`,
        ["Direction", "Rate %", "Taxable value", "Tax", "Documents"],
        [
          ...out.map((r) => [
            "Output (sales)",
            String(r.rateBp / 100),
            r.taxableMinor,
            r.taxMinor,
            String(r.documents),
          ]),
          ...inn.map((r) => [
            "Input (purchases)",
            String(r.rateBp / 100),
            r.taxableMinor,
            r.taxMinor,
            String(r.documents),
          ]),
          ["Net payable", "", "", (sum(out) - sum(inn)).toString(), ""],
        ],
      );
    }
    return {
      from: q.from,
      to: q.to,
      output: out,
      input: inn,
      outputTaxMinor: sum(out).toString(),
      inputTaxMinor: sum(inn).toString(),
      netPayableMinor: (sum(out) - sum(inn)).toString(),
    };
  });

  app.get<{ Params: { id: string } }>("/:id/reports/ledger", async (request, reply) => {
    const b = await business(request, request.params.id);
    const q = z
      .object({
        accountId: Uuid,
        from: IsoDateString,
        to: IsoDateString,
        format: z.enum(["json", "csv"]).default("json"),
      })
      .parse(request.query);
    const acc = await pool.query<{ code: string; name: string; type: string }>(
      "SELECT code, name, type FROM ledger_accounts WHERE id = $1 AND business_id = $2",
      [q.accountId, b.id],
    );
    const a0 = acc.rows[0];
    if (!a0) throw notFound("Account not found");
    const debitNormal = a0.type === "asset" || a0.type === "expense";
    const opening = await pool.query<{ d: string; c: string }>(
      "SELECT COALESCE(sum(debit_minor),0)::text AS d, COALESCE(sum(credit_minor),0)::text AS c FROM journal_lines WHERE account_id = $1 AND entry_date < $2",
      [q.accountId, q.from],
    );
    const lines = await pool.query<{ date: string; no: string; memo: string; debit: string; credit: string }>(
      `SELECT to_char(l.entry_date,'YYYY-MM-DD') AS date, e.entry_no::text AS no, e.memo, l.debit_minor::text AS debit, l.credit_minor::text AS credit
         FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.account_id = $1 AND l.entry_date BETWEEN $2 AND $3 ORDER BY l.entry_date, e.entry_no LIMIT 5000`,
      [q.accountId, q.from, q.to],
    );
    let run = BigInt(opening.rows[0]?.d ?? "0") - BigInt(opening.rows[0]?.c ?? "0");
    if (!debitNormal) run = -run;
    const openingMinor = run;
    const out = lines.rows.map((l) => {
      const delta = BigInt(l.debit) - BigInt(l.credit);
      run += debitNormal ? delta : -delta;
      return {
        date: l.date,
        entryNo: Number(l.no),
        memo: l.memo,
        debitMinor: l.debit,
        creditMinor: l.credit,
        balanceMinor: run.toString(),
      };
    });
    if (q.format === "csv") {
      return csv(
        reply,
        `ledger-${a0.code}`,
        ["Date", "Entry", "Memo", "Debit", "Credit", "Balance"],
        out.map((l) => [l.date, String(l.entryNo), l.memo, l.debitMinor, l.creditMinor, l.balanceMinor]),
      );
    }
    return {
      account: { code: a0.code, name: a0.name, type: a0.type },
      openingMinor: openingMinor.toString(),
      lines: out,
      closingMinor: run.toString(),
    };
  });

  /** Dashboard numbers for one business. */
  app.get<{ Params: { id: string } }>("/:id/overview", async (request) => {
    const a = requireAuth(request);
    const b = await business(request, request.params.id);
    const today = todayIn(a.settings.timezone);
    const monthStart = `${today.slice(0, 7)}-01`;
    const [cash, ar, ap, pl, overdue] = await Promise.all([
      pool.query<{ v: string }>(
        `SELECT COALESCE(sum(l.debit_minor - l.credit_minor),0)::text AS v FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id
          WHERE l.business_id = $1 AND a.type = 'asset' AND a.system_key IN ('cash','bank')`,
        [b.id],
      ),
      pool.query<{ v: string }>(
        "SELECT COALESCE(sum(total_minor - paid_minor),0)::text AS v FROM invoices WHERE business_id=$1 AND kind='sale' AND status='posted'",
        [b.id],
      ),
      pool.query<{ v: string }>(
        "SELECT COALESCE(sum(total_minor - paid_minor),0)::text AS v FROM invoices WHERE business_id=$1 AND kind='purchase' AND status='posted'",
        [b.id],
      ),
      pool.query<{ income: string; expense: string }>(
        `SELECT COALESCE(sum(l.credit_minor - l.debit_minor) FILTER (WHERE a.type='income'),0)::text AS income,
                COALESCE(sum(l.debit_minor - l.credit_minor) FILTER (WHERE a.type='expense'),0)::text AS expense
           FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id
          WHERE l.business_id = $1 AND l.entry_date >= $2 AND a.type IN ('income','expense')`,
        [b.id, monthStart],
      ),
      pool.query<{ n: string; v: string }>(
        `SELECT count(*)::text AS n, COALESCE(sum(total_minor - paid_minor),0)::text AS v FROM invoices
          WHERE business_id=$1 AND kind='sale' AND status='posted' AND paid_minor < total_minor AND due_on < $2`,
        [b.id, today],
      ),
    ]);
    const income = BigInt(pl.rows[0]?.income ?? "0");
    const expense = BigInt(pl.rows[0]?.expense ?? "0");
    return {
      cashMinor: cash.rows[0]?.v,
      receivableMinor: ar.rows[0]?.v,
      payableMinor: ap.rows[0]?.v,
      monthIncomeMinor: income.toString(),
      monthExpenseMinor: expense.toString(),
      monthProfitMinor: (income - expense).toString(),
      overdueCount: Number(overdue.rows[0]?.n ?? 0),
      overdueMinor: overdue.rows[0]?.v,
    };
  });
}

// keep HttpError referenced for callers that want to throw typed errors from this module
export { HttpError };

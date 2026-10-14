import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/security.js";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let biz = "";
let customer = "";
let supplier = "";
let bank = "";
let invoiceId = "";
const acc: Record<string, string> = {};

beforeAll(async () => {
  ({ app, close } = await freshApp());
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "T",
    name: "Asha",
    email: "asha@example.com",
    password: "correct-horse-battery",
  });
  biz = owner.json<{ id: string }>(
    await owner.req("POST", "/api/businesses", {
      name: "Asha Traders",
      booksStart: "2026-04-01",
      gstin: "27ABCDE1234F1Z5",
    }),
  ).id;
  const accounts = owner.json<{ accounts: { id: string; code: string; systemKey: string | null }[] }>(
    await owner.req("GET", `/api/businesses/${biz}/accounts`),
  );
  for (const a of accounts.accounts) acc[a.code] = a.id;
  bank = acc["1010"] as string;
  customer = owner.json<{ id: string }>(
    await owner.req("POST", `/api/businesses/${biz}/parties`, { name: "Cust One", kind: "customer" }),
  ).id;
  supplier = owner.json<{ id: string }>(
    await owner.req("POST", `/api/businesses/${biz}/parties`, { name: "Supp One", kind: "supplier" }),
  ).id;
});
afterAll(async () => {
  await close();
});

const sale = (over: Record<string, unknown> = {}) => ({
  kind: "sale",
  partyId: customer,
  issueOn: "2026-04-10",
  dueOn: "2026-05-10",
  lines: [{ description: "Widget", quantityMilli: "2000", unitPriceMinor: "50000", taxRateBp: 1800 }],
  ...over,
});

describe("posting", () => {
  it("creates a numbered invoice that balances: receivable = sales + GST", async () => {
    const r = await owner.req("POST", `/api/businesses/${biz}/invoices`, sale());
    expect(r.statusCode).toBe(201);
    const body = owner.json<{ invoiceId: string; number: string }>(r);
    invoiceId = body.invoiceId;
    expect(body.number).toBe("INV-0001");
    const tb = owner.json<{
      lines: { code: string; debitMinor: string; creditMinor: string }[];
      balanced: boolean;
    }>(await owner.req("GET", `/api/businesses/${biz}/reports/trial-balance?asOf=2026-04-30`));
    const by = (c: string) => tb.lines.find((l) => l.code === c);
    expect(by("1100")?.debitMinor).toBe("118000"); // 1000.00 + 18% = 1180.00
    expect(by("4000")?.creditMinor).toBe("100000");
    expect(by("2100")?.creditMinor).toBe("18000");
    expect(tb.balanced).toBe(true);
  });

  it("numbers invoices without gaps", async () => {
    const r = owner.json<{ number: string }>(
      await owner.req("POST", `/api/businesses/${biz}/invoices`, sale()),
    );
    expect(r.number).toBe("INV-0002");
  });

  it("records a bill with input credit and pays it", async () => {
    const b = owner.json<{ invoiceId: string; number: string }>(
      await owner.req("POST", `/api/businesses/${biz}/invoices`, {
        kind: "purchase",
        partyId: supplier,
        issueOn: "2026-04-12",
        dueOn: "2026-05-12",
        supplierRef: "S-77",
        expenseAccountId: acc["5100"],
        lines: [
          { description: "Shop rent", quantityMilli: "1000", unitPriceMinor: "2000000", taxRateBp: 1800 },
        ],
      }),
    );
    expect(b.number).toBe("BILL-0001");
    const pay = await owner.req("POST", `/api/businesses/${biz}/invoices/${b.invoiceId}/payments`, {
      paidOn: "2026-04-15",
      amountMinor: "2360000",
      accountId: bank,
    });
    expect(pay.statusCode).toBe(201);
    const inv = owner.json<{ invoice: { paidMinor: string; totalMinor: string } }>(
      await owner.req("GET", `/api/businesses/${biz}/invoices/${b.invoiceId}`),
    );
    expect(inv.invoice.paidMinor).toBe(inv.invoice.totalMinor);
  });

  it("collects a part payment and refuses over-payment", async () => {
    const over = await owner.req("POST", `/api/businesses/${biz}/invoices/${invoiceId}/payments`, {
      paidOn: "2026-04-20",
      amountMinor: "999999999",
      accountId: bank,
    });
    expect(over.statusCode).toBe(400);
    const ok = await owner.req("POST", `/api/businesses/${biz}/invoices/${invoiceId}/payments`, {
      paidOn: "2026-04-20",
      amountMinor: "50000",
      accountId: bank,
    });
    expect(ok.statusCode).toBe(201);
    const ov = owner.json<{ receivableMinor: string }>(
      await owner.req("GET", `/api/businesses/${biz}/overview`),
    );
    expect(ov.receivableMinor).toBe(String(118000 - 50000 + 118000));
  });
});

describe("reports", () => {
  it("balance sheet balances and includes profit to date", async () => {
    const bs = owner.json<{ balanced: boolean; currentEarningsMinor: string }>(
      await owner.req("GET", `/api/businesses/${biz}/reports/balance-sheet?asOf=2026-04-30`),
    );
    expect(bs.balanced).toBe(true);
    // sales 2 x 1000.00 less rent 20000.00 = -18000.00
    expect(bs.currentEarningsMinor).toBe(String(200000 - 2000000));
  });

  it("profit and loss, GST summary, ageing, ledger and CSV exports agree", async () => {
    const pl = owner.json<{ totalIncomeMinor: string; totalExpenseMinor: string }>(
      await owner.req("GET", `/api/businesses/${biz}/reports/profit-loss?from=2026-04-01&to=2026-04-30`),
    );
    expect(pl.totalIncomeMinor).toBe("200000");
    expect(pl.totalExpenseMinor).toBe("2000000");
    const gst = owner.json<{ outputTaxMinor: string; inputTaxMinor: string; netPayableMinor: string }>(
      await owner.req("GET", `/api/businesses/${biz}/reports/gst?from=2026-04-01&to=2026-04-30`),
    );
    expect(gst.outputTaxMinor).toBe("36000");
    expect(gst.inputTaxMinor).toBe("360000");
    expect(gst.netPayableMinor).toBe(String(36000 - 360000));
    const ageing = owner.json<{ rows: { totalMinor: string }[] }>(
      await owner.req("GET", `/api/businesses/${biz}/reports/receivables?asOf=2026-06-30`),
    );
    expect(ageing.rows[0]?.totalMinor).toBe(String(118000 - 50000 + 118000));
    const ledger = owner.json<{ closingMinor: string }>(
      await owner.req(
        "GET",
        `/api/businesses/${biz}/reports/ledger?accountId=${bank}&from=2026-04-01&to=2026-04-30`,
      ),
    );
    expect(ledger.closingMinor).toBe(String(50000 - 2360000));
    const csv = await owner.req(
      "GET",
      `/api/businesses/${biz}/reports/trial-balance?asOf=2026-04-30&format=csv`,
    );
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body).toContain("Accounts receivable");
  });
});

describe("integrity enforced by the database", () => {
  it("refuses an unbalanced journal (through the API and through raw SQL)", async () => {
    const r = await owner.req("POST", `/api/businesses/${biz}/journal`, {
      date: "2026-04-20",
      memo: "bad",
      lines: [
        { accountId: acc["5900"], debitMinor: "100" },
        { accountId: bank, creditMinor: "90" },
      ],
    });
    expect(r.statusCode).toBe(400);
    const c = await app.pool.connect();
    try {
      await c.query("BEGIN");
      const e = await c.query<{ id: string }>(
        "INSERT INTO journal_entries (business_id, entry_no, entry_date, memo, source_type) VALUES ($1, 9999, '2026-04-20', 'raw', 'manual') RETURNING id",
        [biz],
      );
      const entry = e.rows[0]?.id;
      await c.query(
        "INSERT INTO journal_lines (entry_id, business_id, account_id, entry_date, debit_minor) VALUES ($1,$2,$3,'2026-04-20',100)",
        [entry, biz, acc["5900"]],
      );
      await c.query(
        "INSERT INTO journal_lines (entry_id, business_id, account_id, entry_date, credit_minor) VALUES ($1,$2,$3,'2026-04-20',90)",
        [entry, biz, bank],
      );
      await expect(c.query("COMMIT")).rejects.toThrow(/does not balance/);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });

  it("makes posted entries immutable", async () => {
    await expect(app.pool.query("UPDATE journal_lines SET debit_minor = debit_minor + 1")).rejects.toThrow(
      /cannot be changed or deleted/,
    );
    await expect(app.pool.query("DELETE FROM journal_lines")).rejects.toThrow(/cannot be changed or deleted/);
    await expect(app.pool.query("UPDATE journal_entries SET memo = 'x'")).rejects.toThrow(
      /cannot be changed/,
    );
  });

  it("voids by reversal, never reuses a number, and refuses to void a paid invoice", async () => {
    expect(
      (await owner.req("POST", `/api/businesses/${biz}/invoices/${invoiceId}/void`, { date: "2026-04-25" }))
        .statusCode,
    ).toBe(409);
    const fresh = owner.json<{ invoiceId: string }>(
      await owner.req("POST", `/api/businesses/${biz}/invoices`, sale({ issueOn: "2026-04-22" })),
    );
    expect(
      (
        await owner.req("POST", `/api/businesses/${biz}/invoices/${fresh.invoiceId}/void`, {
          date: "2026-04-25",
        })
      ).statusCode,
    ).toBe(200);
    const next = owner.json<{ number: string }>(
      await owner.req("POST", `/api/businesses/${biz}/invoices`, sale({ issueOn: "2026-04-26" })),
    );
    expect(next.number).toBe("INV-0004"); // INV-0003 was voided and is never reused
    const tb = owner.json<{ balanced: boolean }>(
      await owner.req("GET", `/api/businesses/${biz}/reports/trial-balance?asOf=2026-04-30`),
    );
    expect(tb.balanced).toBe(true);
  });

  it("closes the books: nothing can be posted on or before the lock date", async () => {
    expect(
      (await owner.req("PATCH", `/api/businesses/${biz}`, { lockThrough: "2026-04-30" })).statusCode,
    ).toBe(200);
    const r = await owner.req("POST", `/api/businesses/${biz}/invoices`, sale({ issueOn: "2026-04-28" }));
    expect(r.statusCode).toBe(409);
    expect(owner.json<{ error: { message: string } }>(r).error.message).toMatch(/closed through/);
    const later = await owner.req(
      "POST",
      `/api/businesses/${biz}/invoices`,
      sale({ issueOn: "2026-05-02", dueOn: "2026-06-02" }),
    );
    expect(later.statusCode).toBe(201);
  });
});

describe("access", () => {
  it("lets members raise invoices but not close books, void or post manual journals", async () => {
    const hh = owner.json<{ household: { id: string } }>(await owner.req("GET", "/api/auth/me")).household.id;
    await app.pool.query(
      "INSERT INTO users (household_id,email,name,password_hash,role) VALUES ($1,'m@example.com','Mem',$2,'member')",
      [hh, await hashPassword("member-password-123")],
    );
    const m = new Client(app);
    await m.req("POST", "/api/auth/login", { email: "m@example.com", password: "member-password-123" });
    expect(
      (
        await m.req(
          "POST",
          `/api/businesses/${biz}/invoices`,
          sale({ issueOn: "2026-05-05", dueOn: "2026-06-05" }),
        )
      ).statusCode,
    ).toBe(201);
    expect((await m.req("PATCH", `/api/businesses/${biz}`, { lockThrough: "2026-05-31" })).statusCode).toBe(
      403,
    );
    expect(
      (await m.req("POST", `/api/businesses/${biz}/journal`, { date: "2026-05-05", memo: "x", lines: [] }))
        .statusCode,
    ).toBe(403);
    expect((await m.req("POST", `/api/businesses/${biz}/invoices/${invoiceId}/void`, {})).statusCode).toBe(
      403,
    );
  });

  it("does not show a business to another household", async () => {
    const h = await app.pool.query<{ id: string }>(
      "INSERT INTO households (name) VALUES ('Other') RETURNING id",
    );
    const b = await app.pool.query<{ id: string }>(
      "INSERT INTO businesses (household_id, name, books_start) VALUES ($1,'Secret','2026-01-01') RETURNING id",
      [h.rows[0]?.id],
    );
    expect((await owner.req("GET", `/api/businesses/${b.rows[0]?.id}/accounts`)).statusCode).toBe(404);
    const list = owner.json<{ businesses: { name: string }[] }>(await owner.req("GET", "/api/businesses"));
    expect(list.businesses.map((x) => x.name)).not.toContain("Secret");
  });
});

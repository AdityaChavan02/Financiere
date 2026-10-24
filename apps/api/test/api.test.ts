import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp, multipart } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let accountId = "";
let account2Id = "";
let foodId = "";

beforeAll(async () => {
  ({ app, close } = await freshApp());
  owner = new Client(app);
});
afterAll(async () => {
  await close();
});

const CREDS = {
  householdName: "Test Home",
  name: "Asha",
  email: "asha@example.com",
  password: "correct-horse-battery",
  currency: "INR",
};

describe("setup and sessions", () => {
  it("reports that setup is needed, then creates the household and signs in", async () => {
    const s = owner.json<{ needsSetup: boolean }>(await owner.req("GET", "/api/auth/status"));
    expect(s.needsSetup).toBe(true);
    const res = await owner.req("POST", "/api/auth/register", CREDS);
    expect(res.statusCode).toBe(201);
    expect(res.headers["set-cookie"]).toContain("HttpOnly");
    const me = owner.json<{ user: { role: string }; household: { currency: string } }>(
      await owner.req("GET", "/api/auth/me"),
    );
    expect(me.user.role).toBe("owner");
    expect(me.household.currency).toBe("INR");
  });

  it("closes registration after the first household", async () => {
    const other = new Client(app);
    const res = await other.req("POST", "/api/auth/register", { ...CREDS, email: "second@example.com" });
    expect(res.statusCode).toBe(403);
  });

  it("rejects weak passwords and bad logins with one generic message", async () => {
    const c = new Client(app);
    const weak = await c.req("POST", "/api/auth/register", { ...CREDS, password: "short" });
    expect(weak.statusCode).toBe(400);
    const bad = await c.req("POST", "/api/auth/login", {
      email: CREDS.email,
      password: "wrong-password-123",
    });
    const unknown = await c.req("POST", "/api/auth/login", {
      email: "nobody@example.com",
      password: "wrong-password-123",
    });
    expect(bad.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(bad.body).toBe(unknown.body);
  });

  it("requires the CSRF header on writes", async () => {
    const res = await owner.req("POST", "/api/accounts", { name: "x" }, { csrf: false });
    expect(res.statusCode).toBe(403);
  });

  it("refuses unauthenticated reads", async () => {
    const res = await new Client(app).req("GET", "/api/accounts");
    expect(res.statusCode).toBe(401);
  });

  it("stores only a hash of the session token", async () => {
    const { rows } = await app.pool.query<{ token_hash: Buffer }>("SELECT token_hash FROM sessions LIMIT 1");
    const raw = owner.cookie.split("=")[1] ?? "";
    expect(rows[0]?.token_hash.toString("utf8")).not.toContain(raw);
    expect(rows[0]?.token_hash.length).toBe(32);
  });
});

describe("accounts, transactions, transfers", () => {
  it("creates accounts with exact balances", async () => {
    const a = owner.json<{ account: { id: string; balanceMinor: string } }>(
      await owner.req("POST", "/api/accounts", {
        name: "HDFC Savings",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "1000000",
        openingDate: "2026-01-01",
      }),
    );
    accountId = a.account.id;
    expect(a.account.balanceMinor).toBe("1000000");
    const b = owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name: "Cash",
        kind: "cash",
        currency: "INR",
        openingDate: "2026-01-01",
      }),
    );
    account2Id = b.account.id;
  });

  it("validates input and reports field errors", async () => {
    const res = await owner.req("POST", "/api/accounts", {
      name: "",
      kind: "nope",
      currency: "inr",
      openingDate: "2026-13-01",
    });
    expect(res.statusCode).toBe(400);
    const body = owner.json<{ error: { code: string; details: unknown[] } }>(res);
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.details.length).toBeGreaterThanOrEqual(3);
  });

  it("books a transaction and updates the balance", async () => {
    const cats = owner.json<{ categories: { id: string; name: string }[] }>(
      await owner.req("GET", "/api/categories"),
    );
    foodId = cats.categories.find((c) => c.name === "Food & dining")?.id as string;
    expect(foodId).toBeTruthy();
    const res = await owner.req("POST", "/api/transactions", {
      accountId,
      postedOn: "2026-04-02",
      amountMinor: "-45000",
      payee: "Swiggy",
      categoryId: foodId,
    });
    expect(res.statusCode).toBe(201);
    const list = owner.json<{ accounts: { id: string; balanceMinor: string }[] }>(
      await owner.req("GET", "/api/accounts"),
    );
    expect(list.accounts.find((a) => a.id === accountId)?.balanceMinor).toBe("955000");
  });

  it("rejects amounts that are not integer strings", async () => {
    for (const amountMinor of ["12.50", "1e5", "abc", "99999999999999999"]) {
      const res = await owner.req("POST", "/api/transactions", {
        accountId,
        postedOn: "2026-04-02",
        amountMinor,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("makes a transfer as two linked legs that cancel out and leaves income/expense alone", async () => {
    const res = await owner.req("POST", "/api/transactions/transfers", {
      fromAccountId: accountId,
      toAccountId: account2Id,
      postedOn: "2026-04-03",
      amountMinor: "200000",
    });
    expect(res.statusCode).toBe(201);
    const dash = owner.json<{ cashflow: { month: string; expenseMinor: string }[] }>(
      await owner.req("GET", "/api/reports/dashboard?months=3&asOf=2026-04-15"),
    );
    expect(dash.cashflow.find((m) => m.month === "2026-04")?.expenseMinor).toBe("45000"); // transfer not counted
    const list = owner.json<{ transactions: { id: string; isTransfer: boolean }[] }>(
      await owner.req("GET", `/api/transactions?accountId=${account2Id}`),
    );
    const leg = list.transactions.find((t) => t.isTransfer);
    expect(leg).toBeTruthy();
    const del = owner.json<{ removed: number }>(await owner.req("DELETE", `/api/transactions/${leg?.id}`));
    expect(del.removed).toBe(2);
  });

  it("paginates with a keyset cursor", async () => {
    for (let i = 1; i <= 5; i++) {
      await owner.req("POST", "/api/transactions", {
        accountId,
        postedOn: `2026-03-0${i}`,
        amountMinor: "-100",
        payee: `P${i}`,
      });
    }
    const p1 = owner.json<{ transactions: { payee: string }[]; nextCursor: string | null }>(
      await owner.req("GET", "/api/transactions?limit=3&to=2026-03-31"),
    );
    expect(p1.transactions.map((t) => t.payee)).toEqual(["P5", "P4", "P3"]);
    const p2 = owner.json<{ transactions: { payee: string }[]; nextCursor: string | null }>(
      await owner.req(
        "GET",
        `/api/transactions?limit=3&to=2026-03-31&cursor=${encodeURIComponent(p1.nextCursor as string)}`,
      ),
    );
    expect(p2.transactions.map((t) => t.payee)).toEqual(["P2", "P1"]);
    expect(p2.nextCursor).toBeNull();
  });

  it("searches safely (wildcards typed by the user are literal)", async () => {
    await owner.req("POST", "/api/transactions", {
      accountId,
      postedOn: "2026-04-05",
      amountMinor: "-1",
      payee: "50% off store",
    });
    const hit = owner.json<{ transactions: unknown[] }>(await owner.req("GET", "/api/transactions?q=50%25"));
    expect(hit.transactions).toHaveLength(1);
    const none = owner.json<{ transactions: unknown[] }>(
      await owner.req("GET", "/api/transactions?q=%25%25%25"),
    );
    expect(none.transactions).toHaveLength(0);
  });
});

describe("rules and categorisation", () => {
  it("auto-categorises new transactions and re-applies to old ones", async () => {
    const r = await owner.req("POST", "/api/rules", {
      field: "payee",
      op: "contains",
      value: "zomato",
      categoryId: foodId,
    });
    expect(r.statusCode).toBe(201);
    const t = owner.json<{ transaction: { categoryId: string; categorizedBy: string } }>(
      await owner.req("POST", "/api/transactions", {
        accountId,
        postedOn: "2026-04-06",
        amountMinor: "-30000",
        payee: "ZOMATO ORDER",
      }),
    );
    expect(t.transaction.categoryId).toBe(foodId);
    expect(t.transaction.categorizedBy).toBe("rule");
    await app.pool.query(
      "UPDATE transactions SET category_id = NULL, categorized_by = '' WHERE payee = 'ZOMATO ORDER'",
    );
    const applied = owner.json<{ categorized: number }>(
      await owner.req("POST", "/api/transactions/apply-rules", {}),
    );
    expect(applied.categorized).toBe(1);
  });

  it("refuses dangerous regex rules", async () => {
    const r = await owner.req("POST", "/api/rules", {
      field: "payee",
      op: "regex",
      value: "(a+)+$",
      categoryId: foodId,
    });
    expect(r.statusCode).toBe(400);
  });
});

describe("import", () => {
  const csv = [
    "Date,Narration,Chq./Ref.No.,Withdrawal Amt.,Deposit Amt.,Closing Balance",
    "01/05/26,UPI-ZOMATO-1,000111,300.00,,9700.00",
    "02/05/26,SALARY MAY,000222,,50000.00,59700.00",
    "02/05/26,UPI-ZOMATO-1,000111,300.00,,59400.00",
  ].join("\n");

  it("parses a CSV statement into a table", async () => {
    const m = multipart("statement.csv", csv);
    const res = await app.inject({
      method: "POST",
      url: "/api/import/parse",
      headers: { ...m.headers, cookie: owner.cookie },
      payload: m.body,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { rows: string[][] };
    expect(body.rows).toHaveLength(4);
  });

  it("commits once and ignores the same statement the second time", async () => {
    const rows = [
      { date: "2026-05-01", description: "UPI-ZOMATO-1", reference: "000111", amountMinor: "-30000" },
      { date: "2026-05-02", description: "SALARY MAY", reference: "000222", amountMinor: "5000000" },
      { date: "2026-05-02", description: "UPI-ZOMATO-1", reference: "000111", amountMinor: "-30000" },
    ];
    const first = owner.json<{ imported: number; skipped: number }>(
      await owner.req("POST", "/api/import/commit", { accountId, rows, filename: "may.csv" }),
    );
    expect(first).toMatchObject({ imported: 3, skipped: 0 });
    const second = owner.json<{ imported: number; skipped: number }>(
      await owner.req("POST", "/api/import/commit", { accountId, rows, filename: "may.csv" }),
    );
    expect(second).toMatchObject({ imported: 0, skipped: 3 });
    const zomato = owner.json<{ transactions: { categoryId: string | null }[] }>(
      await owner.req("GET", "/api/transactions?q=ZOMATO-1&from=2026-05-01"),
    );
    expect(zomato.transactions.every((t) => t.categoryId === foodId)).toBe(true);
  });

  it("rejects an unreadable .xls with a helpful message", async () => {
    const m = multipart(
      "old.xls",
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      "application/vnd.ms-excel",
    );
    const res = await app.inject({
      method: "POST",
      url: "/api/import/parse",
      headers: { ...m.headers, cookie: owner.cookie },
      payload: m.body,
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("saving it again as .xlsx or .csv");
  });
});

describe("export", () => {
  it("neutralises spreadsheet formulas in CSV", async () => {
    await owner.req("POST", "/api/transactions", {
      accountId,
      postedOn: "2026-05-10",
      amountMinor: "-1",
      payee: '=HYPERLINK("http://x","click")',
    });
    const res = await owner.req("GET", "/api/export/transactions.csv");
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("'=HYPERLINK");
    expect(res.body).not.toMatch(/,=HYPERLINK/);
  });

  it("produces a valid XLSX file", async () => {
    const res = await owner.req("GET", "/api/export/transactions.xlsx");
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.subarray(0, 2).toString()).toBe("PK");
  });

  it("exports a complete JSON backup for owners/admins only", async () => {
    const res = await owner.req("GET", "/api/export/backup.json");
    const body = JSON.parse(res.body) as { transactions: unknown[]; accounts: unknown[]; version: number };
    expect(body.version).toBe(1);
    expect(body.accounts.length).toBe(2);
    expect(body.transactions.length).toBeGreaterThan(5);
  });
});

describe("tenant isolation and roles", () => {
  it("never reveals another household's records", async () => {
    const h = await app.pool.query<{ id: string }>(
      "INSERT INTO households (name) VALUES ('Other') RETURNING id",
    );
    const hid = h.rows[0]?.id as string;
    const a = await app.pool.query<{ id: string }>(
      "INSERT INTO accounts (household_id, name, kind, currency, opening_date) VALUES ($1,'Secret','bank','INR','2026-01-01') RETURNING id",
      [hid],
    );
    const foreign = a.rows[0]?.id as string;
    expect((await owner.req("PATCH", `/api/accounts/${foreign}`, { name: "hacked" })).statusCode).toBe(404);
    expect((await owner.req("DELETE", `/api/accounts/${foreign}`)).statusCode).toBe(404);
    expect(
      (
        await owner.req("POST", "/api/transactions", {
          accountId: foreign,
          postedOn: "2026-01-01",
          amountMinor: "1",
        })
      ).statusCode,
    ).toBe(400);
    const list = owner.json<{ accounts: { name: string }[] }>(await owner.req("GET", "/api/accounts"));
    expect(list.accounts.map((x) => x.name)).not.toContain("Secret");
  });

  it("keeps viewers read-only", async () => {
    const { hashPassword } = await import("../src/security.js");
    const me = owner.json<{ household: { id: string } }>(await owner.req("GET", "/api/auth/me"));
    await app.pool.query(
      "INSERT INTO users (household_id, email, name, password_hash, role) VALUES ($1,'view@example.com','Viewer',$2,'viewer')",
      [me.household.id, await hashPassword("viewer-password-123")],
    );
    const v = new Client(app);
    expect(
      (await v.req("POST", "/api/auth/login", { email: "view@example.com", password: "viewer-password-123" }))
        .statusCode,
    ).toBe(200);
    expect((await v.req("GET", "/api/accounts")).statusCode).toBe(200);
    expect(
      (
        await v.req("POST", "/api/accounts", {
          name: "x",
          kind: "cash",
          currency: "INR",
          openingDate: "2026-01-01",
        })
      ).statusCode,
    ).toBe(403);
    expect((await v.req("GET", "/api/export/backup.json")).statusCode).toBe(403);
  });

  it("keeps the audit trail append-only", async () => {
    await expect(app.pool.query("UPDATE audit_events SET action = 'x'")).rejects.toThrow(/append-only/);
    await expect(app.pool.query("DELETE FROM audit_events")).rejects.toThrow(/append-only/);
    const { rows } = await app.pool.query<{ n: string }>("SELECT count(*)::text AS n FROM audit_events");
    expect(Number(rows[0]?.n)).toBeGreaterThan(10);
  });
});

describe("dashboard", () => {
  it("returns a coherent summary", async () => {
    const d = owner.json<{
      netWorth: { netMinor: string };
      cashflow: unknown[];
      accounts: unknown[];
      uncategorizedCount: number;
    }>(await owner.req("GET", "/api/reports/dashboard?months=6&asOf=2026-05-15"));
    expect(d.cashflow).toHaveLength(6);
    expect(d.accounts).toHaveLength(2);
    expect(BigInt(d.netWorth.netMinor)).toBeGreaterThan(0n);
  });
});

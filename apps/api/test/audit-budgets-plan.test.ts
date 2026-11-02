/**
 * Audit (budgets: carry-forward, copy to next month, typical spend, bills set aside, percentages).
 * Each figure is worked out in the comment before it is compared with the app.
 * Findings are it.fails markers; AUDIT_SHOW=1 runs them as plain tests to read the failure messages.
 */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";
let today = "";
let month = "";
let day = 0;
const failing = process.env.AUDIT_SHOW ? it : it.fails;

/** A month key moved by n months (UTC, so no machine time zone can move it). */
const shift = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

interface Line {
  categoryId: string;
  budgetMinor: string;
  rolledInMinor: string;
  spentMinor: string;
  availableMinor: string;
  remainingMinor: string;
  billsReservedMinor: string;
  freeMinor: string;
  ratio: number;
  status: string;
  typicalMinor: string;
}
interface BudgetMonth {
  lines: Line[];
  summary: { expectedIncomeMinor: string | null; unbudgetedSpentMinor: string };
}
const budgetMonth = async (m: string) => c.json<BudgetMonth>(await c.req("GET", `/api/budgets?month=${m}`));
const cat = async (name: string) =>
  c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind: "expense", parentId: null })).id;
const setBudget = async (m: string, categoryId: string, amountMinor: string) => {
  const r = await c.req("PUT", "/api/budgets", { month: m, categoryId, amountMinor });
  expect(r.statusCode).toBe(200);
};
const spend = async (postedOn: string, amountMinor: string, categoryId: string) => {
  const r = await c.req("POST", "/api/transactions", {
    accountId: acct,
    postedOn,
    amountMinor,
    payee: "Audit purchase",
    memo: "",
    categoryId,
  });
  expect(r.statusCode).toBe(201);
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
};
let elec = "";

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  const r = await c.req("POST", "/api/auth/register", {
    householdName: "Audit budgets plan",
    name: "Owner",
    email: "audit-budgets-plan@example.com",
    password: "an audit plan password",
    currency: "INR",
  });
  expect(r.statusCode).toBe(201);
  acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "10000000",
      openingDate: "2025-01-01",
    }),
  ).account.id;
  today = c.json<{ asOf: string }>(await c.req("GET", "/api/home")).asOf;
  month = today.slice(0, 7);
  day = Number(today.slice(8, 10));
});

afterAll(async () => close());

describe("carry-forward of unused money (rollover)", () => {
  it("hand-worked: 1000.00 budget, 400.00 spent, then 1000.00 budget and 1500.00 spent: 100.00 carries on", async () => {
    // Carry A. M-2: 1000.00 budget, 400.00 spent -> 600.00 carries into M-1.
    // M-1: 600.00 + 1000.00 budget - 1500.00 spent = 100.00 carries into M (the rule: carry never below zero).
    // M: 1000.00 budget + 100.00 carried = 1100.00 available.
    const a = await cat("Carry A");
    const m2 = shift(month, -2);
    const m1 = shift(month, -1);
    await setBudget(m2, a, "100000");
    await setBudget(m1, a, "100000");
    await setBudget(month, a, "100000");
    await spend(`${m2}-10`, "-40000", a);
    await spend(`${m1}-12`, "-150000", a);
    expect((await c.req("PUT", "/api/budgets/rollover", { categoryId: a, enabled: true, fromMonth: m2 })).statusCode).toBe(200);

    const bm1 = (await budgetMonth(m1)).lines.find((l) => l.categoryId === a) as Line;
    expect(bm1).toMatchObject({ rolledInMinor: "60000", availableMinor: "160000", spentMinor: "150000", remainingMinor: "10000" });
    expect(bm1.ratio).toBe(0.9375);
    expect(bm1.status).toBe("warning");

    const bm = (await budgetMonth(month)).lines.find((l) => l.categoryId === a) as Line;
    expect(bm).toMatchObject({ rolledInMinor: "10000", availableMinor: "110000" });
  });

  it("hand-worked: overspending does not become debt; the next month starts from 0 and then gets the unused 1000.00", async () => {
    // Carry B. M-2: 1000.00 budget, 1500.00 spent -> carry is 0, not -500.00.
    // M-1: 0 + 1000.00 budget, nothing spent -> 1000.00 carries into M.
    const b = await cat("Carry B");
    const m2 = shift(month, -2);
    const m1 = shift(month, -1);
    await setBudget(m2, b, "100000");
    await setBudget(m1, b, "100000");
    await setBudget(month, b, "100000");
    await spend(`${m2}-03`, "-150000", b);
    await c.req("PUT", "/api/budgets/rollover", { categoryId: b, enabled: true, fromMonth: m2 });
    const bm2 = (await budgetMonth(m2)).lines.find((l) => l.categoryId === b) as Line;
    expect(bm2).toMatchObject({ rolledInMinor: "0", remainingMinor: "-50000", status: "over" });
    const bm = (await budgetMonth(month)).lines.find((l) => l.categoryId === b) as Line;
    expect(bm.rolledInMinor).toBe("100000");
  });
});

describe("copying a budget to the next month", () => {
  it("copies every amount exactly, leaves an edited amount alone unless asked, and copies income", async () => {
    const next = shift(month, 1);
    const before = await budgetMonth(month);
    const copyLines = before.lines.filter((l) => l.categoryId);
    const r1 = c.json<{ copied: number; incomeCopied: boolean }>(
      await c.req("POST", "/api/budgets/copy", { from: month, to: next }),
    );
    expect(r1.copied).toBe(copyLines.length);
    const after = await budgetMonth(next);
    for (const l of copyLines) {
      const n = after.lines.find((x) => x.categoryId === l.categoryId);
      expect(n?.budgetMinor).toBe(l.budgetMinor);
    }
    // an amount edited for next month is kept by a plain copy
    const a = copyLines.find((l) => l.budgetMinor === "100000")?.categoryId as string;
    await setBudget(next, a, "90000");
    const r2 = c.json<{ copied: number }>(await c.req("POST", "/api/budgets/copy", { from: month, to: next }));
    expect(r2.copied).toBe(0);
    expect((await budgetMonth(next)).lines.find((x) => x.categoryId === a)?.budgetMinor).toBe("90000");
    // and replaced when the person asks for it
    const r3 = c.json<{ copied: number }>(
      await c.req("POST", "/api/budgets/copy", { from: month, to: next, overwrite: true }),
    );
    expect(r3.copied).toBeGreaterThan(0);
    expect((await budgetMonth(next)).lines.find((x) => x.categoryId === a)?.budgetMinor).toBe("100000");
  });

  it("copies the expected income of the month", async () => {
    const next = shift(month, 1);
    expect((await c.req("PUT", "/api/budgets/income", { month, expectedIncomeMinor: "300000" })).statusCode).toBe(200);
    await c.req("PUT", "/api/budgets/income", { month: next, expectedIncomeMinor: null });
    const r = c.json<{ incomeCopied: boolean }>(await c.req("POST", "/api/budgets/copy", { from: month, to: next }));
    expect(r.incomeCopied).toBe(true);
    expect((await budgetMonth(next)).summary.expectedIncomeMinor).toBe("300000");
  });

  // F-B7
  failing("F-B7: asking to overwrite a copy also replaces next month's expected income (the route says it never overwrites unless asked)", async () => {
    const next = shift(month, 1);
    await c.req("PUT", "/api/budgets/income", { month: next, expectedIncomeMinor: "250000" });
    await c.req("POST", "/api/budgets/copy", { from: month, to: next, overwrite: true });
    expect((await budgetMonth(next)).summary.expectedIncomeMinor).toBe("300000");
  });
});

describe("typical spend", () => {
  // F-B8
  failing("F-B8: a typical month is the median of the six months before, zeros included (budget-service.ts:170), not of the months with spending", async () => {
    // Typical. Spent 50.00 in M-2 and 50.00 in M-1 and nothing in the other four of the six months M-6..M-1.
    // Median of [0,0,0,0,5000,5000] = (0 + 0) / 2 = 0.
    const t = await cat("Typical");
    await spend(`${shift(month, -2)}-05`, "-5000", t);
    await spend(`${shift(month, -1)}-05`, "-5000", t);
    const s = c.json<{ suggestions: { categoryId: string; typicalMinor: string }[] }>(
      await c.req("GET", `/api/budgets/suggest?month=${month}`),
    ).suggestions.find((x) => x.categoryId === t);
    expect(s?.typicalMinor ?? "0").toBe("0");
  });
});

describe("bills set aside against a budget", () => {
  // F-B4
  it("F-B4 (fixed): a bill whose payment is already spent (a suggested match) is not set aside a second time", async () => {
    // Electricity: budget 100.00 this month. Bill 50.00 due today, paid today by a 50.00 debit already in spending.
    // Free = 100.00 - 50.00 spent - 0 still to pay = 50.00. The app says 0 (50.00 taken twice).
    const e = await cat("Electricity");
    elec = e;
    await setBudget(month, e, "10000");
    const bill = await c.req("POST", "/api/recurring", {
      name: "Electricity bill",
      kind: "bill",
      accountId: acct,
      amountMinor: "5000",
      frequency: "monthly",
      dayOfMonth: day,
      startsOn: addDays(today, -1),
      notifyDays: 3,
      categoryId: e,
    });
    expect(bill.statusCode).toBe(201);
    const tx = await spend(today, "-5000", e);
    const { rows } = await app.pool.query<{ id: string; household_id: string }>(
      `SELECT o.id, o.household_id
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE s.name = 'Electricity bill' AND o.due_on = $1`,
      [today],
    );
    expect(rows.length).toBe(1);
    const occ = rows[0] as { id: string; household_id: string };
    await app.pool.query(
      `INSERT INTO recurring_allocations (household_id, occurrence_id, transaction_id, allocated_minor, state, source)
       VALUES ($1, $2, $3, 5000, 'suggested', 'auto')`,
      [occ.household_id, occ.id, tx],
    );
    const line = (await budgetMonth(month)).lines.find((l) => l.categoryId === e) as Line;
    expect(line.spentMinor).toBe("5000");
    expect(line.freeMinor).toBe("5000");
  });

  it("once the match is confirmed the same bill is set aside zero times and the money is counted once", async () => {
    await app.pool.query("UPDATE recurring_allocations SET state = 'confirmed' WHERE state = 'suggested'");
    const line = (await budgetMonth(month)).lines.find((l) => l.categoryId === elec) as Line;
    expect(line.billsReservedMinor).toBe("0");
    expect(line.freeMinor).toBe("5000");
  });
});

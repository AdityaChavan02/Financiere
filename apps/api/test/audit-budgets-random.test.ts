/**
 * Audit (budgets, home overview, dashboard cash flow): a seeded random household, reconciled against a second
 * reading of the rules written here, applied to the rows as they are STORED. The app may categorise a row itself
 * after it is entered, so the figures must follow the stored category, not the one that was typed.
 *
 * Rules used for the second reading (packages/core/src/definitions.ts, budget-service.ts):
 *  - spent is money out, less credits in an expense category; transfers, excluded rows and credits in an income or
 *    transfer category (or with no category) are not spent;
 *  - money in is a credit in an income category or with no category;
 *  - a budget holds what is spent in its own category and in sub-categories that have no budget of their own
 *    (the nearest budgeted ancestor); spending with no budgeted ancestor is outside the budgets;
 *  - a debit with no category is outside the budgets and is also "uncategorised".
 * The generator uses a fixed seed, so a failure reproduces exactly.
 */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const failing = process.env.AUDIT_SHOW ? it : it.fails;

/** mulberry32: a small seeded generator, the same sequence every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const shift = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
const lastDay = (ym: string) => {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const ids: Record<string, string> = {};
let main = "";
let savings = "";
let today = "";
let prev = "";

/** One row as stored, after the app has finished with it: what the rules are applied to. */
interface Stored {
  month: string;
  amount: bigint;
  categoryId: string | null;
  kind: string | null; // the category's kind: expense, income, transfer
  transfer: boolean;
  excluded: boolean;
}
let stored: Stored[] = [];
let parentOf = new Map<string, string | null>();

async function loadStored(): Promise<Stored[]> {
  const { rows } = await app.pool.query<{
    month: string;
    amount: string;
    category_id: string | null;
    kind: string | null;
    is_transfer: boolean;
    excluded: boolean;
  }>(
    `SELECT to_char(t.posted_on,'YYYY-MM') AS month, t.amount_minor::text AS amount, t.category_id,
            k.kind, t.is_transfer, t.excluded
       FROM transactions t LEFT JOIN categories k ON k.id = t.category_id`,
  );
  const cats = await app.pool.query<{ id: string; parent_id: string | null }>("SELECT id, parent_id FROM categories");
  parentOf = new Map(cats.rows.map((r) => [r.id, r.parent_id]));
  return rows.map((r) => ({
    month: r.month,
    amount: BigInt(r.amount),
    categoryId: r.category_id,
    kind: r.kind,
    transfer: r.is_transfer,
    excluded: r.excluded,
  }));
}

/** The rule, applied to the stored rows of one month. */
function reckon(month: string, budgeted: Set<string>) {
  const live = stored.filter((x) => x.month === month && !x.transfer && !x.excluded);
  const spendOf = (x: Stored): bigint => {
    if (x.kind === "income") return 0n; // an income category is never spending
    if (x.amount < 0n) return -x.amount;
    if (x.amount > 0n && x.kind === "expense") return -x.amount; // a refund in an expense category reduces it
    return 0n;
  };
  const nearestBudgeted = (cat: string): string | null => {
    let cur: string | null | undefined = cat;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      if (budgeted.has(cur)) return cur;
      seen.add(cur);
      cur = parentOf.get(cur);
    }
    return null;
  };
  const byBudget = new Map<string, bigint>();
  let spent = 0n;
  let outside = 0n;
  let uncategorised = 0n;
  for (const x of live) {
    const s = spendOf(x);
    if (s === 0n) continue;
    spent += s;
    const owner = x.categoryId === null ? null : nearestBudgeted(x.categoryId);
    if (owner) byBudget.set(owner, (byBudget.get(owner) ?? 0n) + s);
    else outside += s;
    if (x.categoryId === null) uncategorised += s;
  }
  const income = live
    .filter((x) => x.amount > 0n && (x.categoryId === null || x.kind === "income"))
    .reduce((t, x) => t + x.amount, 0n);
  return { spent, income, outside, uncategorised, byBudget };
}

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  const r = await c.req("POST", "/api/auth/register", {
    householdName: "Audit budgets random",
    name: "Owner",
    email: "audit-budgets-random@example.com",
    password: "an audit random password",
    currency: "INR",
  });
  expect(r.statusCode).toBe(201);
  const mk = async (name: string) =>
    c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name,
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2025-01-01",
      }),
    ).account.id;
  main = await mk("Main");
  savings = await mk("Savings");
  // some names already exist in the household's defaults: use those rather than making a second one
  const existing = c.json<{ categories: { id: string; name: string; parentId?: string | null }[] }>(
    await c.req("GET", "/api/categories"),
  ).categories;
  const cat = async (name: string, kind: string, parentId: string | null = null) => {
    const hit = existing.find((x) => x.name === name && (x.parentId ?? null) === parentId);
    if (hit) return hit.id;
    const made = await c.req("POST", "/api/categories", { name, kind, parentId });
    expect(made.statusCode).toBe(201);
    return c.json<{ id: string }>(made).id;
  };
  ids.food = await cat("Food", "expense");
  ids.groceries = await cat("Groceries", "expense", ids.food);
  ids.dining = await cat("Dining", "expense", ids.food);
  ids.transport = await cat("Transport", "expense");
  ids.gifts = await cat("Gifts", "expense");
  ids.salary = await cat("Salary", "income");
  today = c.json<{ asOf: string }>(await c.req("GET", "/api/home")).asOf;
  prev = shift(today.slice(0, 7), -1);
});

afterAll(async () => close());

describe("seeded random household, reconciled to a second reading of the rules", () => {
  it("creates 160 random rows over three months (fixed seed), some excluded and some transfers", async () => {
    const r = rng(20261102);
    const months = [shift(prev, -2), shift(prev, -1), prev];
    const pick = (x: number) => Math.floor(r() * x);
    let transfers = 0;
    let excludedCount = 0;
    for (let i = 0; i < 160; i++) {
      const month = months[pick(3)] as string;
      const postedOn = `${month}-${String(1 + pick(28)).padStart(2, "0")}`;
      const roll = r();
      const magnitude = BigInt(100 + pick(9900));
      if (roll >= 0.95) {
        const res = await c.req("POST", "/api/transactions/transfers", {
          fromAccountId: main,
          toAccountId: savings,
          postedOn,
          amountMinor: magnitude.toString(),
          memo: "audit transfer",
        });
        expect(res.statusCode).toBe(201);
        transfers++;
        continue;
      }
      let cat: string | null;
      let amount: bigint;
      if (roll < 0.35) {
        cat = ids.groceries as string;
        amount = -magnitude;
      } else if (roll < 0.5) {
        cat = ids.dining as string;
        amount = -magnitude;
      } else if (roll < 0.6) {
        cat = ids.transport as string;
        amount = -magnitude;
      } else if (roll < 0.65) {
        cat = ids.gifts as string;
        amount = -magnitude;
      } else if (roll < 0.8) {
        cat = null;
        amount = -magnitude;
      } else if (roll < 0.88) {
        cat = null;
        amount = magnitude;
      } else {
        cat = ids.salary as string;
        amount = magnitude * 20n;
      }
      const body: Record<string, unknown> = {
        accountId: r() < 0.8 ? main : savings,
        postedOn,
        amountMinor: amount.toString(),
        payee: `Audit row ${i}`,
        memo: "",
      };
      if (cat) body.categoryId = cat;
      const res = await c.req("POST", "/api/transactions", body);
      expect(res.statusCode).toBe(201);
      if (r() < 0.08) {
        const id = c.json<{ transaction: { id: string } }>(res).transaction.id;
        expect((await c.req("PATCH", `/api/transactions/${id}`, { excluded: true })).statusCode).toBe(200);
        excludedCount++;
      }
    }
    stored = await loadStored();
    expect(stored.length).toBeGreaterThan(150);
    expect(transfers).toBeGreaterThan(0);
    expect(excludedCount).toBeGreaterThan(0);
  });

  it("the budget screen's spent per budgeted category equals the rule's figure, for the last full month", async () => {
    expect(
      (await c.req("PUT", "/api/budgets", { month: prev, categoryId: ids.food, amountMinor: "60000" })).statusCode,
    ).toBe(200);
    await c.req("PUT", "/api/budgets", { month: prev, categoryId: ids.groceries, amountMinor: "30000" });
    await c.req("PUT", "/api/budgets", { month: prev, categoryId: ids.transport, amountMinor: "20000" });
    const budgeted = new Set([ids.food, ids.groceries, ids.transport] as string[]);
    const want = reckon(prev, budgeted);

    const b = c.json<{
      lines: { categoryId: string; spentMinor: string }[];
      summary: { unbudgetedSpentMinor: string; uncategorisedSpentMinor: string };
    }>(await c.req("GET", `/api/budgets?month=${prev}`));
    for (const id of budgeted) {
      const got = b.lines.find((l) => l.categoryId === id)?.spentMinor;
      expect(got).toBe((want.byBudget.get(id) ?? 0n).toString());
    }
    expect(b.summary.unbudgetedSpentMinor).toBe(want.outside.toString());
    expect(b.summary.uncategorisedSpentMinor).toBe(want.uncategorised.toString());
  });

  it("the cash flow for that month: money out, money in, and the category parts add up to money out", async () => {
    const want = reckon(prev, new Set());
    const d = c.json<{
      cashflow: { month: string; incomeMinor: string; expenseMinor: string }[];
      spendingByCategory: { totalMinor: string }[];
      spendingOtherMinor: string;
    }>(await c.req("GET", `/api/reports/dashboard?asOf=${lastDay(prev)}&months=3`));
    const cf = d.cashflow.find((x) => x.month === prev);
    expect(cf?.expenseMinor).toBe(want.spent.toString());
    expect(cf?.incomeMinor).toBe(want.income.toString());
    const parts = d.spendingByCategory.reduce((t, x) => t + BigInt(x.totalMinor), 0n) + BigInt(d.spendingOtherMinor);
    expect(parts).toBe(want.spent);
  });

  it("the home overview for that month: left to spend is the budgets less spending outside them, each row counted once", async () => {
    const budgeted = new Set([ids.food, ids.groceries, ids.transport] as string[]);
    const want = reckon(prev, budgeted);
    const spentIn = [...want.byBudget.values()].reduce((t, v) => t + v, 0n);
    const h = c.json<{
      overview: {
        basis: string;
        receivedMinor: string;
        spentMinor: string;
        totalSpentMinor: string;
        outsideBudgetsMinor: string;
        leftToSpendMinor: string;
      };
    }>(await c.req("GET", `/api/home?asOf=${lastDay(prev)}`));
    expect(h.overview.basis).toBe("budget");
    expect(h.overview.receivedMinor).toBe(want.income.toString());
    expect(h.overview.spentMinor).toBe(spentIn.toString());
    expect(h.overview.outsideBudgetsMinor).toBe(want.outside.toString());
    expect(h.overview.totalSpentMinor).toBe(want.spent.toString());
    // budgets 600.00 + 300.00 + 200.00 = 1100.00
    expect(h.overview.leftToSpendMinor).toBe((110000n - spentIn - want.outside).toString());
  });

  // F-B5b
  it("F-B5b (fixed): the category parts on the dashboard add up to the month's money out as the cash flow shows it, with a row dated tomorrow", async () => {
    // a row tomorrow (in this month, as long as tomorrow is not the first of next month)
    const tomorrow = addDays(today, 1);
    expect(tomorrow.slice(0, 7)).toBe(today.slice(0, 7));
    await c.req("POST", "/api/transactions", {
      accountId: main,
      postedOn: tomorrow,
      amountMinor: "-2500",
      payee: "Audit future row",
      memo: "",
      categoryId: ids.groceries,
    });
    const d = c.json<{
      cashflow: { month: string; expenseMinor: string }[];
      spendingByCategory: { totalMinor: string }[];
      spendingOtherMinor: string;
    }>(await c.req("GET", `/api/reports/dashboard?asOf=${today}&months=3`));
    const cf = d.cashflow.find((x) => x.month === today.slice(0, 7));
    const parts = d.spendingByCategory.reduce((t, x) => t + BigInt(x.totalMinor), 0n) + BigInt(d.spendingOtherMinor);
    expect(parts).toBe(BigInt(cf?.expenseMinor ?? "0"));
  });
});

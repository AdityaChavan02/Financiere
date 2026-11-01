import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let bank = "";
let bank2 = "";
let loan = "";
let cat: Record<string, string> = {};

const iso = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA");
const today = iso(0);
const month = today.slice(0, 7);
const shift = (m: string, d: number) => {
  const [y, mm] = m.split("-").map(Number) as [number, number];
  const i = y * 12 + (mm - 1) + d;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
};

async function account(name: string, kind = "bank", balance = "10000000", currency = "INR") {
  const r = await c.req("POST", "/api/accounts", {
    name,
    kind,
    currency,
    openingBalanceMinor: balance,
    openingDate: "2025-01-01",
  });
  return c.json<{ account: { id: string } }>(r).account.id;
}
async function category(name: string, parentId: string | null = null) {
  const r = await c.req("POST", "/api/categories", { name, kind: "expense", parentId });
  return c.json<{ id: string }>(r).id;
}
async function tx(body: Record<string, unknown>) {
  const r = await c.req("POST", "/api/transactions", { accountId: bank, postedOn: today, ...body });
  expect(r.statusCode).toBe(201);
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
}
async function budget(m: string, categoryId: string, amountMinor: string) {
  return c.req("PUT", "/api/budgets", { month: m, categoryId, amountMinor });
}
interface Line {
  categoryId: string;
  budgetMinor: string;
  rolledInMinor: string;
  spentMinor: string;
  remainingMinor: string;
  billsReservedMinor: string;
  freeMinor: string;
  status: string;
}
async function lines(m: string) {
  return c.json<{
    lines: Line[];
    unbudgeted: { categoryId: string | null; spentMinor: string }[];
    summary: { budgetedMinor: string; unallocatedMinor: string | null; expectedIncomeMinor: string | null };
  }>(await c.req("GET", `/api/budgets?month=${m}`));
}

beforeAll(async () => {
  ({ app, close } = await freshApp());
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "T",
    name: "Asha",
    email: "asha@example.com",
    password: "correct-horse-battery",
  });
  bank = await account("Bank");
  bank2 = await account("Second bank");
  loan = await account("Home loan", "loan", "-5000000");
  cat = {
    food: await category("ZFood"),
    fun: await category("ZFun"),
    travel: await category("ZTravel"),
  };
  cat.fruit = await category("ZFruit", cat.food as string);
});
afterAll(async () => close());

describe("budgets", () => {
  it("counts a sub-category against the parent budget, and against its own once it has one", async () => {
    await budget(month, cat.food as string, "100000");
    await tx({ amountMinor: "-30000", payee: "Veg", categoryId: cat.fruit });
    await tx({ amountMinor: "-20000", payee: "Lunch", categoryId: cat.food });
    let b = await lines(month);
    expect(b.lines.find((l) => l.categoryId === cat.food)?.spentMinor).toBe("50000");

    await budget(month, cat.fruit as string, "10000");
    b = await lines(month);
    expect(b.lines.find((l) => l.categoryId === cat.food)?.spentMinor).toBe("20000"); // fruit now stands alone
    expect(b.lines.find((l) => l.categoryId === cat.fruit)?.spentMinor).toBe("30000");
    expect(b.lines.find((l) => l.categoryId === cat.fruit)?.status).toBe("over");
  });

  it("carries unused money into the next month only when rollover is on, and never goes negative", async () => {
    const prev = shift(month, -2);
    const mid = shift(month, -1);
    await budget(prev, cat.fun as string, "50000");
    await budget(mid, cat.fun as string, "50000");
    await budget(month, cat.fun as string, "50000");
    await tx({ amountMinor: "-10000", payee: "Cinema", categoryId: cat.fun, postedOn: `${prev}-10` });
    await tx({ amountMinor: "-90000", payee: "Concert", categoryId: cat.fun, postedOn: `${mid}-10` });

    // off: nothing carries
    let l = (await lines(month)).lines.find((x) => x.categoryId === cat.fun);
    expect(l?.rolledInMinor).toBe("0");

    const on = await c.req("PUT", "/api/budgets/rollover", {
      categoryId: cat.fun,
      enabled: true,
      fromMonth: prev,
    });
    expect(on.statusCode).toBe(200);
    l = (await lines(month)).lines.find((x) => x.categoryId === cat.fun);
    // prev: 50,000 - 10,000 = 40,000 carried; mid: 40,000 + 50,000 - 90,000 = 0 (floors at zero)
    expect(l?.rolledInMinor).toBe("0");

    await tx({ amountMinor: "-5000", payee: "Cafe", categoryId: cat.fun, postedOn: `${mid}-12` });
    // mid now: 40,000 + 50,000 - 95,000 = -5,000 -> 0; still zero. Lower the concert instead:
    await c.req(
      "PATCH",
      `/api/transactions/${(await app.pool.query("SELECT id FROM transactions WHERE payee='Concert'")).rows[0]?.id}`,
      {
        amountMinor: "-30000",
      },
    );
    l = (await lines(month)).lines.find((x) => x.categoryId === cat.fun);
    // mid: 40,000 + 50,000 - 35,000 = 55,000 carried into this month
    expect(l?.rolledInMinor).toBe("55000");
    expect(BigInt(l?.remainingMinor ?? "0")).toBe(105000n);

    await c.req("PUT", "/api/budgets/rollover", { categoryId: cat.fun, enabled: false });
    expect((await lines(month)).lines.find((x) => x.categoryId === cat.fun)?.rolledInMinor).toBe("0");
  });

  it("sets unpaid bills aside and reports the free amount", async () => {
    await budget(month, cat.travel as string, "100000");
    const r = await c.req("POST", "/api/recurring", {
      name: "Cab pass",
      amountMinor: "30000",
      frequency: "monthly",
      dayOfMonth: 28,
      accountId: bank,
      categoryId: cat.travel,
      startsOn: `${month}-01`,
    });
    expect(r.statusCode).toBe(201);
    const l = (await lines(month)).lines.find((x) => x.categoryId === cat.travel);
    expect(l?.billsReservedMinor).toBe("30000");
    expect(l?.freeMinor).toBe("70000");
  });

  it("copies, moves between envelopes, and plans against expected income", async () => {
    const next = shift(month, 1);
    const copy = c.json<{ copied: number }>(
      await c.req("POST", "/api/budgets/copy", { from: month, to: next }),
    );
    expect(copy.copied).toBeGreaterThanOrEqual(2);
    const again = c.json<{ copied: number }>(
      await c.req("POST", "/api/budgets/copy", { from: month, to: next }),
    );
    expect(again.copied).toBe(0); // existing amounts are kept

    await c.req("PUT", "/api/budgets/income", { month: next, expectedIncomeMinor: "1000000" });
    const plan = await lines(next);
    expect(plan.summary.expectedIncomeMinor).toBe("1000000");
    expect(BigInt(plan.summary.unallocatedMinor ?? "0")).toBe(
      1_000_000n - BigInt(plan.summary.budgetedMinor),
    );

    const tooMuch = await c.req("POST", "/api/budgets/move", {
      month: next,
      fromCategoryId: cat.travel,
      toCategoryId: cat.fun,
      amountMinor: "999999999",
    });
    expect(tooMuch.statusCode).toBe(409);
    const moved = await c.req("POST", "/api/budgets/move", {
      month: next,
      fromCategoryId: cat.travel,
      toCategoryId: cat.fun,
      amountMinor: "25000",
    });
    expect(moved.statusCode).toBe(200);
    const after = await lines(next);
    expect(after.lines.find((l) => l.categoryId === cat.travel)?.budgetMinor).toBe("75000");
    expect(after.lines.find((l) => l.categoryId === cat.fun)?.budgetMinor).toBe("75000");
  });
});

describe("transfers", () => {
  it("proposes a pair as pending, keeps it out of spending, and remembers a rejection", async () => {
    const out = await tx({ amountMinor: "-777700", payee: "To savings", postedOn: iso(-1) });
    const into = await tx({
      accountId: bank2,
      amountMinor: "777700",
      payee: "From current",
      postedOn: today,
    });
    const before = await app.pool.query("SELECT in_analytics FROM transactions WHERE id = $1", [out]);
    expect(before.rows[0]?.in_analytics).toBe(true);

    const res = c.json<{ matched: number }>(await c.req("POST", "/api/transfers/auto-match", {}));
    expect(res.matched).toBe(1);
    const list = c.json<{
      transfers: { id: string; status: string; inflowId: string }[];
      pendingCount: number;
    }>(await c.req("GET", "/api/transfers?status=pending"));
    expect(list.pendingCount).toBe(1);
    expect(list.transfers[0]?.inflowId).toBe(into);
    const after = await app.pool.query(
      "SELECT in_analytics, is_transfer FROM transactions WHERE id = ANY($1)",
      [[out, into]],
    );
    expect(after.rows.every((r) => r.is_transfer && r.in_analytics === false)).toBe(true);

    const id = list.transfers[0]?.id;
    expect((await c.req("POST", `/api/transfers/${id}/reject`, {})).statusCode).toBe(200);
    const back = await app.pool.query("SELECT is_transfer FROM transactions WHERE id = ANY($1)", [
      [out, into],
    ]);
    expect(back.rows.every((r) => r.is_transfer === false)).toBe(true);
    // never proposed again
    expect(c.json<{ matched: number }>(await c.req("POST", "/api/transfers/auto-match", {})).matched).toBe(0);
  });

  it("confirms a pending pair, and links by hand when the window or amounts do not line up", async () => {
    const out = await tx({ amountMinor: "-424200", payee: "Move", postedOn: iso(-2) });
    await tx({ accountId: bank2, amountMinor: "424200", payee: "Receive", postedOn: iso(-1) });
    expect(c.json<{ matched: number }>(await c.req("POST", "/api/transfers/auto-match", {})).matched).toBe(1);
    const t = c.json<{ transfers: { id: string }[] }>(await c.req("GET", "/api/transfers?status=pending"))
      .transfers[0];
    expect((await c.req("POST", `/api/transfers/${t?.id}/confirm`, {})).statusCode).toBe(200);
    expect((await c.req("POST", `/api/transfers/${t?.id}/confirm`, {})).statusCode).toBe(404);

    // different amounts cannot be linked
    const a = await tx({ amountMinor: "-1000", payee: "x1" });
    const b = await tx({ accountId: bank2, amountMinor: "2000", payee: "x2" });
    const bad = await c.req("POST", "/api/transfers", { inflowTransactionId: b, outflowTransactionId: a });
    expect(bad.statusCode).toBe(400);
    expect(out).toBeTruthy();
  });

  it("counts the outgoing leg of a loan payment as spending, but not a plain transfer", async () => {
    const mk = async (to: string, amount: string) => {
      const r = await c.req("POST", "/api/transactions/transfers", {
        fromAccountId: bank,
        toAccountId: to,
        postedOn: today,
        amountMinor: amount,
      });
      expect(r.statusCode).toBe(201);
    };
    const spentBefore = BigInt(
      (
        await app.pool.query(
          "SELECT COALESCE(-sum(amount_minor),0)::text AS s FROM analytics_lines WHERE amount_minor < 0",
        )
      ).rows[0]?.s,
    );
    await mk(bank2, "111100");
    const afterPlain = BigInt(
      (
        await app.pool.query(
          "SELECT COALESCE(-sum(amount_minor),0)::text AS s FROM analytics_lines WHERE amount_minor < 0",
        )
      ).rows[0]?.s,
    );
    expect(afterPlain).toBe(spentBefore);
    await mk(loan, "222200");
    const afterLoan = BigInt(
      (
        await app.pool.query(
          "SELECT COALESCE(-sum(amount_minor),0)::text AS s FROM analytics_lines WHERE amount_minor < 0",
        )
      ).rows[0]?.s,
    );
    expect(afterLoan - afterPlain).toBe(222_200n);
    const kind = await app.pool.query("SELECT kind FROM transactions WHERE amount_minor = -222200");
    expect(kind.rows[0]?.kind).toBe("loan_payment");
  });

  it("requires the received amount for another currency, and checks it against a known rate", async () => {
    const usd = await account("USD account", "bank", "0", "USD");
    const r = await c.req("POST", "/api/transactions/transfers", {
      fromAccountId: bank,
      toAccountId: usd,
      postedOn: today,
      amountMinor: "8325000",
    });
    expect(r.statusCode).toBe(400);
    const ok = await c.req("POST", "/api/transactions/transfers", {
      fromAccountId: bank,
      toAccountId: usd,
      postedOn: today,
      amountMinor: "8325000",
      toAmountMinor: "100000",
    });
    expect(ok.statusCode).toBe(201);
  });
});

describe("rules", () => {
  it("matches compound conditions, runs on existing transactions, honours hand-set values, and keeps history", async () => {
    const tag = c.json<{ id: string }>(await c.req("POST", "/api/tags", { name: "Auto" })).id;
    const swiggyA = await tx({ amountMinor: "-45000", payee: "SWIGGY ORDER A" });
    const swiggyBig = await tx({ amountMinor: "-250000", payee: "SWIGGY PARTY" });
    const pinned = await tx({ amountMinor: "-30000", payee: "SWIGGY PINNED", categoryId: cat.fun });

    const create = await c.req("POST", "/api/rules", {
      name: "Swiggy small orders",
      conditions: {
        match: "all",
        items: [
          { field: "payee", op: "contains", value: "swiggy" },
          { field: "amount", op: "lt", value: "100000" },
        ],
      },
      actions: [
        { type: "set_category", categoryId: cat.food },
        { type: "add_tags", tagIds: [tag] },
      ],
    });
    expect(create.statusCode).toBe(201);
    const id = c.json<{ id: string }>(create).id;

    const preview = c.json<{ matched: number; wouldChange: number }>(
      await c.req("POST", `/api/rules/${id}/preview`, {}),
    );
    expect(preview.matched).toBeGreaterThanOrEqual(2);
    expect(preview.wouldChange).toBeGreaterThanOrEqual(1);

    const run = c.json<{ modified: number }>(await c.req("POST", `/api/rules/${id}/run`, {}));
    expect(run.modified).toBeGreaterThanOrEqual(1);
    const rows = await app.pool.query(
      "SELECT id, category_id, (SELECT count(*) FROM transaction_tags x WHERE x.transaction_id = t.id)::int AS tags FROM transactions t WHERE id = ANY($1)",
      [[swiggyA, swiggyBig, pinned]],
    );
    const by = new Map(rows.rows.map((r) => [r.id, r]));
    expect(by.get(swiggyA)?.category_id).toBe(cat.food);
    expect(by.get(swiggyA)?.tags).toBe(1);
    expect(by.get(swiggyBig)?.category_id).not.toBe(cat.food); // too large for this rule (the dictionary may still put a Swiggy order under dining)
    expect(by.get(pinned)?.category_id).toBe(cat.fun); // chosen by hand: left alone

    const forced = c.json<{ modified: number }>(
      await c.req("POST", `/api/rules/${id}/run`, { ignoreLocks: true }),
    );
    expect(forced.modified).toBeGreaterThanOrEqual(1);
    expect(
      (await app.pool.query("SELECT category_id FROM transactions WHERE id = $1", [pinned])).rows[0]
        ?.category_id,
    ).toBe(cat.food);

    const runs = c.json<{ runs: { ruleId: string; execution: string; modified: number }[] }>(
      await c.req("GET", `/api/rules/runs?ruleId=${id}`),
    );
    expect(runs.runs.length).toBeGreaterThanOrEqual(2);
    expect(runs.runs[0]?.execution).toBe("manual");
  });

  it("applies rules to new transactions and lets an earlier rule win; reordering changes the winner", async () => {
    const first = c.json<{ id: string }>(
      await c.req("POST", "/api/rules", {
        name: "Uber to travel",
        priority: 10,
        conditions: { match: "all", items: [{ field: "payee", op: "contains", value: "uberride" }] },
        actions: [{ type: "set_category", categoryId: cat.travel }],
      }),
    ).id;
    const second = c.json<{ id: string }>(
      await c.req("POST", "/api/rules", {
        name: "Uber to fun",
        priority: 20,
        conditions: { match: "all", items: [{ field: "payee", op: "contains", value: "uberride" }] },
        actions: [{ type: "set_category", categoryId: cat.fun }],
      }),
    ).id;
    const t1 = await tx({ amountMinor: "-9900", payee: "UBERRIDE 4412" });
    expect(
      (await app.pool.query("SELECT category_id FROM transactions WHERE id=$1", [t1])).rows[0]?.category_id,
    ).toBe(cat.travel);

    const all = c.json<{ rules: { id: string }[] }>(await c.req("GET", "/api/rules")).rules.map((r) => r.id);
    const reordered = [second, first, ...all.filter((i) => i !== first && i !== second)];
    expect((await c.req("PUT", "/api/rules/order", { ids: reordered })).statusCode).toBe(200);
    expect((await c.req("PUT", "/api/rules/order", { ids: [first] })).statusCode).toBe(409);
    const t2 = await tx({ amountMinor: "-8800", payee: "UBERRIDE 9001" });
    expect(
      (await app.pool.query("SELECT category_id FROM transactions WHERE id=$1", [t2])).rows[0]?.category_id,
    ).toBe(cat.fun);
  });

  it("keeps the simple form working and rejects unsafe or empty rules", async () => {
    const simple = await c.req("POST", "/api/rules", {
      field: "payee",
      op: "contains",
      value: "bigbasket",
      categoryId: cat.food,
      priority: 5,
      active: true,
    });
    expect(simple.statusCode).toBe(201);
    const list = c.json<{ rules: { id: string; field: string | null; conditions: { items: unknown[] } }[] }>(
      await c.req("GET", "/api/rules"),
    );
    const mine = list.rules.find((r) => r.field === "payee");
    expect(mine?.conditions.items).toHaveLength(1);

    const empty = await c.req("POST", "/api/rules", {
      name: "x",
      conditions: { match: "all", items: [] },
      actions: [{ type: "exclude" }],
    });
    expect(empty.statusCode).toBe(400);
    const unsafe = await c.req("POST", "/api/rules", {
      name: "x",
      conditions: { match: "all", items: [{ field: "payee", op: "regex", value: "(a+)+$" }] },
      actions: [{ type: "exclude" }],
    });
    expect(unsafe.statusCode).toBe(400);
    const foreign = await c.req("POST", "/api/rules", {
      name: "x",
      conditions: { match: "all", items: [{ field: "payee", op: "contains", value: "a" }] },
      actions: [{ type: "set_category", categoryId: "11111111-1111-4111-8111-111111111111" }],
    });
    expect(foreign.statusCode).toBe(400);
  });

  it("creates a rule from a payee and applies it to what exists", async () => {
    await tx({ amountMinor: "-1500", payee: "Blue Tokai Coffee" });
    await tx({ amountMinor: "-1800", payee: "BLUE TOKAI COFFEE 2" });
    const r = c.json<{ id: string; modified: number }>(
      await c.req("POST", "/api/rules/from-payee", {
        payee: "blue tokai",
        categoryId: cat.food,
        applyToExisting: true,
      }),
    );
    expect(r.modified).toBe(2);
  });
});

/**
 * Audit (budgets, home overview, coming up). Hand-worked paise examples, and the second reading of each rule
 * written here from the rule, not copied from the code under test.
 *
 * Findings are asserted with it.fails: the assertion states the CORRECT behaviour; the suite stays green while the
 * defect exists, and turns red (fails the it.fails) the day it is fixed, so the marker is then removed.
 */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";
let groceries = "";
let today = "";
let month = "";
let day = 0;

/** Calendar arithmetic on ISO dates, in UTC so no machine time zone can move a day. */
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

interface Home {
  asOf: string;
  overview: {
    spentMinor: string;
    totalSpentMinor: string;
    outsideBudgetsMinor: string;
    stillToPayMinor: string;
    otherBillsToPayMinor: string;
    overdueCount: number;
    overdueMinor: string;
    basis: "budget" | "income";
    envelopeMinor: string;
    leftToSpendMinor: string;
  };
  comingUp: {
    windows: Record<
      "d7" | "d30",
      { payMinor: string; projectedMinor: string; lowestMinor: string; lowestOn: string }
    >;
    items: { name: string; inDays: number; dueOn: string }[];
  };
}

// AUDIT_SHOW=1 runs the defect markers as plain tests, so each failure message can be read
const failing = process.env.AUDIT_SHOW ? it : it.fails;

const home = async () => c.json<Home>(await c.req("GET", "/api/home"));

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  const r = await c.req("POST", "/api/auth/register", {
    householdName: "Audit budgets home",
    name: "Owner",
    email: "audit-budgets-home@example.com",
    password: "an audit budgets password",
    currency: "INR",
  });
  expect(r.statusCode).toBe(201);
  acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "1000000",
      openingDate: "2025-01-01",
    }),
  ).account.id;
  groceries = (
    c.json<{ categories: { id: string; name: string }[] }>(await c.req("GET", "/api/categories")).categories.find(
      (x) => x.name === "Groceries",
    ) as { id: string }
  ).id;
  // the household's own notion of today (its time zone), not the machine's
  today = c.json<Home>(await c.req("GET", "/api/home")).asOf;
  month = today.slice(0, 7);
  day = Number(today.slice(8, 10));
});

afterAll(async () => close());

describe("hand-worked: left to spend on the budget basis", () => {
  it("budget 500.00, groceries 123.45 out, 20.00 out with no category: left 356.55, all else as worked", async () => {
    expect((await c.req("PUT", "/api/budgets", { month, categoryId: groceries, amountMinor: "50000" })).statusCode).toBe(
      200,
    );
    await c.req("POST", "/api/transactions", {
      accountId: acct,
      postedOn: today,
      amountMinor: "-12345",
      payee: "Weekly shop",
      memo: "",
      categoryId: groceries,
    });
    await c.req("POST", "/api/transactions", {
      accountId: acct,
      postedOn: today,
      amountMinor: "-2000",
      payee: "Cash",
      memo: "",
    });
    const h = await home();
    expect(h.overview.basis).toBe("budget");
    expect(h.overview.spentMinor).toBe("12345");
    expect(h.overview.totalSpentMinor).toBe("14345");
    expect(h.overview.outsideBudgetsMinor).toBe("2000");
    // 500.00 - 123.45 - 20.00 = 356.55
    expect(h.overview.leftToSpendMinor).toBe("35655");
  });
});

describe("bills still to pay", () => {
  it("a bill with no budget that falls today is shown as still to pay beside the figure", async () => {
    await c.req("POST", "/api/recurring", {
      name: "Water board",
      kind: "bill",
      accountId: acct,
      amountMinor: "4000",
      frequency: "monthly",
      dayOfMonth: day,
      startsOn: addDays(today, -1),
      notifyDays: 3,
    });
    const h = await home();
    expect(h.comingUp.windows.d7.payMinor).toBe("4000");
    expect(h.overview.otherBillsToPayMinor).toBe("4000");
  });

  // F-B1: decided, not a defect. Left to spend is what is left of the budgets; a bill with no budget is reported beside it
  // (home.test.ts documents this), and the copy on the screen now says so. This test records the decision.
  it("left to spend leaves a bill with no budget out of the figure, and reports it beside it", async () => {
    const h = await home();
    // 500.00 - 123.45 - 20.00 = 356.55, the Water board (40.00, due today, in no budget) is beside it
    expect(h.overview.leftToSpendMinor).toBe("35655");
    expect(h.overview.otherBillsToPayMinor).toBe("4000");
  });
});

describe("overdue and the 3-day grace", () => {
  it("a bill one day late is inside its 3-day grace, so it is not counted as overdue", async () => {
    await c.req("POST", "/api/recurring", {
      name: "Gas agency",
      kind: "bill",
      accountId: acct,
      amountMinor: "1000",
      frequency: "monthly",
      dayOfMonth: Number(addDays(today, -1).slice(8, 10)),
      startsOn: addDays(today, -1),
      notifyDays: 3,
      graceDays: 3,
    });
    const summary = c.json<{ overdueCount: number; overdueMinor: string }>(await c.req("GET", "/api/recurring/summary"));
    // the recurring screen's own rule (recurring-service.ts derivedState): overdue only after due + grace days
    expect(summary.overdueCount).toBe(0);
  });

  // F-B2
  it("F-B2 (fixed): the home screen counts a bill inside its grace days as overdue, unlike the recurring screen", async () => {
    const h = await home();
    const summary = c.json<{ overdueCount: number }>(await c.req("GET", "/api/recurring/summary"));
    expect(h.overview.overdueCount).toBe(summary.overdueCount);
    expect(h.overview.overdueCount).toBe(0);
  });
});

describe("coming up: the same money in every figure", () => {
  // F-B3
  it("F-B3 (fixed): the projected balance and the lowest point in the same window agree (the overdue bill is in one and not the other)", async () => {
    const h = await home();
    const d7 = h.comingUp.windows.d7;
    // the only moves are the bills: overdue Gas (10.00) and Water board (40.00), both on today.
    // Running balance ends at its lowest point, so projected must equal lowest.
    expect(d7.projectedMinor).toBe(d7.lowestMinor);
  });

  it("the lowest point is the balance after every move in the window (hand check)", async () => {
    const h = await home();
    // bank 10000.00 - 123.45 - 20.00 = 9856.55; less Gas 10.00 and Water 40.00 = 9806.55
    expect(h.comingUp.windows.d7.lowestMinor).toBe("980655");
  });
});

describe("the same spend on two lines of one screen", () => {
  // F-B5
  it("a transaction dated tomorrow is not counted in what was spent so far (overview) ...", async () => {
    await c.req("POST", "/api/transactions", {
      accountId: acct,
      postedOn: addDays(today, 1),
      amountMinor: "-3000",
      payee: "Advance purchase",
      memo: "",
      categoryId: groceries,
    });
    const h = await home();
    expect(h.overview.totalSpentMinor).toBe("14345");
  });

  // F-B5
  it("F-B5 (fixed): spent in budgets is never more than everything spent (a future-dated row is in one figure and not the other)", async () => {
    const h = await home();
    // spent in budgets counts the whole month, everything spent counts to today: the subset cannot be larger
    expect(BigInt(h.overview.spentMinor)).toBeLessThanOrEqual(BigInt(h.overview.totalSpentMinor));
  });
});

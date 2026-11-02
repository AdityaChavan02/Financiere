/**
 * Audit of loans, plan, goals, pots and bills at the API level (financial-logic-audit).
 * Tests that demonstrate a defect assert the CORRECT behaviour and are written with it.fails so the suite stays green
 * and flips when the defect is fixed.
 */
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const ymd = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};
const today = ymd(0);

async function account(body: Record<string, unknown>) {
  return c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", { currency: "INR", openingDate: "2020-01-01", openingBalanceMinor: "0", ...body }),
  ).account.id;
}
async function setting(set: Record<string, unknown>) {
  const r = await c.req("PATCH", "/api/settings", { set });
  expect(r.statusCode, r.body).toBe(200);
}

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Audit",
    name: "Asha",
    email: "audit@example.com",
    password: "correct-horse-battery",
    currency: "INR",
  });
});
afterEach(() => vi.useRealTimers());
afterAll(async () => close());

describe("pace read over the household's own window (goalPaceDays)", () => {
  it("default 90 days: a pot that took 60,000 in the window is saving 20,000 a month", async () => {
    const acc = await account({ name: "Pot account", kind: "bank" });
    const goal = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", { name: "Pace pot goal", targetMinor: "100000000", accounts: [{ accountId: acc }] }),
    ).id;
    const pot = c.json<{ id: string }>(
      await c.req("POST", `/api/goals/${goal}/pots`, { name: "P90", targetMinor: "100000000", targetDate: ymd(300) }),
    ).id;
    await c.req("POST", `/api/goal-pots/${pot}/entries`, { amountMinor: "6000000", onDate: today });
    const pots = c.json<{ pots: { id: string; pacePerMonthMinor: string }[] }>(await c.req("GET", "/api/pots")).pots;
    expect(pots.find((p) => p.id === pot)?.pacePerMonthMinor).toBe("2000000");
  });

  it.fails("F-P1 with a 180-day window the same 60,000 is 10,000 a month, not 20,000 (pots screen)", async () => {
    await setting({ goalPaceDays: 180 });
    const acc = await account({ name: "Pot account 180", kind: "bank" });
    const goal = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", { name: "Pace pot goal 180", targetMinor: "100000000", accounts: [{ accountId: acc }] }),
    ).id;
    const pot = c.json<{ id: string }>(
      await c.req("POST", `/api/goals/${goal}/pots`, { name: "P180", targetMinor: "100000000", targetDate: ymd(300) }),
    ).id;
    await c.req("POST", `/api/goal-pots/${pot}/entries`, { amountMinor: "6000000", onDate: today });
    const pots = c.json<{ pots: { id: string; pacePerMonthMinor: string }[] }>(await c.req("GET", "/api/pots")).pots;
    // 6,000,000 paise over 180 days = 1,000,000 per 30 days
    expect(pots.find((p) => p.id === pot)?.pacePerMonthMinor).toBe("1000000");
    await setting({ goalPaceDays: 90 });
  });

  it.fails("F-P1 goals: with a 180-day window 60,000 saved is 10,000 a month, not 20,000", async () => {
    await setting({ goalPaceDays: 180 });
    const acc = await account({ name: "Goal pace account", kind: "bank", openingBalanceMinor: "100000" });
    const id = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", { name: "Pace goal 180", targetMinor: "900000", accounts: [{ accountId: acc }] }),
    ).id;
    await c.req("POST", "/api/transactions", { accountId: acc, postedOn: today, amountMinor: "60000", payee: "Saved" });
    const g = c.json<{ goal: { paceMinor: string } }>(await c.req("GET", `/api/goals/${id}`)).goal;
    expect(g.paceMinor).toBe("10000");
    await setting({ goalPaceDays: 90 });
  });
});

describe("overdue means the same on every screen", () => {
  it.fails("F-B1 a bill 2 days late (default 3 grace days) is overdue on Home and on the Bills page alike", async () => {
    const acc = await account({ name: "Bills account", kind: "bank" });
    const due = ymd(-2);
    const r = await c.req("POST", "/api/recurring", {
      name: "Late broadband",
      kind: "bill",
      accountId: acc,
      amountMinor: "150000",
      frequency: "monthly",
      dayOfMonth: Number(due.slice(8)),
      startsOn: ymd(-3),
    });
    expect(r.statusCode, r.body).toBe(201);
    const home = c.json<{ overview: { overdueCount: number; overdueMinor: string } }>(await c.req("GET", "/api/home")).overview;
    const bills = c.json<{ overdueCount: number; overdueMinor: string }>(await c.req("GET", "/api/recurring/summary"));
    expect(home.overdueCount).toBeGreaterThanOrEqual(1);
    expect(bills.overdueCount).toBe(home.overdueCount);
    expect(bills.overdueMinor).toBe(home.overdueMinor);
  });
});

describe("plan: what falls due inside the span", () => {
  it.fails("F-P2 a one-month plan from 31/01 looks to 28/02, so a pot due 02/03 is not 'due in the span'", async () => {
    const acc = await account({ name: "Plan account", kind: "bank" });
    const goal = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", { name: "Plan goal", targetMinor: "100000000", accounts: [{ accountId: acc }] }),
    ).id;
    await c.req("POST", `/api/goals/${goal}/pots`, { name: "Due 2 March", targetMinor: "5000000", targetDate: "2027-03-02" });
    // 12:00 IST on 31/01/2027
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-31T06:30:00Z") });
    const r = await c.req("GET", "/api/plan?months=1");
    vi.useRealTimers();
    expect(r.statusCode, r.body).toBe(200);
    const plan = c.json<{ asOf: string; plan: { dueInHorizon: { dueMinor: string } } }>(r);
    expect(plan.asOf).toBe("2027-01-31");
    expect(plan.plan.dueInHorizon.dueMinor).toBe("0");
  });
});

describe("loan: one schedule, one interest figure", () => {
  it.fails("F-L1 'interest in the last year' (insight) equals the interest in the loan screen's own schedule when a prepayment lowers the payment", async () => {
    const start = ymd(-3 * 365);
    const loan = await account({
      name: "Prepaid home loan",
      kind: "loan",
      subtype: "mortgage",
      openingBalanceMinor: "-100000000",
      openingDate: start,
      details: {
        rateBp: 900,
        termMonths: 240,
        startDate: start,
        originalPrincipalMinor: "100000000",
        prepayments: [{ on: ymd(-18 * 30), amountMinor: "30000000", effect: "lower-payment" }],
      },
    });
    const sched = c.json<{ instalments: { date: string; interestMinor: string }[] }>(await c.req("GET", `/api/accounts/${loan}/loan`));
    const yearAgo = new Date(`${today}T00:00:00Z`);
    yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
    const from = yearAgo.toISOString().slice(0, 10);
    const expected = sched.instalments
      .filter((i) => i.date > from && i.date <= today)
      .reduce((s, i) => s + BigInt(i.interestMinor), 0n);
    expect(expected > 0n).toBe(true);
    const ins = c.json<{ insights: { id: string; title: string }[] }>(await c.req("GET", "/api/insights")).insights.find((i) => i.id === "loan-interest");
    expect(ins, "the loan-interest insight is present").toBeTruthy();
    const digits = (ins?.title.match(/[\d,]+(?:\.\d+)?/)?.[0] ?? "0").replace(/,/g, "");
    const shown = BigInt(Math.round(Number(digits) * 100));
    // the insight is a rounded rupee figure at most one rupee away from the schedule's own total
    const diff = shown > expected ? shown - expected : expected - shown;
    expect(diff <= 100n, `insight ${shown} vs schedule ${expected}`).toBe(true);
  });
});

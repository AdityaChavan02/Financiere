import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let member: Client;

/** a date inside a previous full month, so it counts as history for the plan */
const inMonthsAgo = (n: number, day = 10) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - n);
  d.setDate(day);
  return d.toLocaleDateString("en-CA");
};

interface PlanResponse {
  currency: string;
  basedOn: { months: number; dependants: number };
  assumptions: { inflationPct: number; returns: { equity: number } };
  disclaimer: string;
  plan: {
    horizonMonths: number;
    today: {
      monthlyIncomeMinor: string;
      monthlyExpenseMinor: string;
      monthlySurplusMinor: string;
      liquidMinor: string;
      emergencyGapMinor: string;
    };
    allocation: { target: Record<string, number>; current: Record<string, number> };
    atHorizon: { nominalMinor: string; realMinor: string };
    independence: { numberTodayMinor: string; monthlyNeededMinor: string };
    protection: { id: string; status: string }[];
    steps: { id: string }[];
    projection: { month: number }[];
  };
}
const plan = async (c: Client, query = "") => c.json<PlanResponse>(await c.req("GET", `/api/plan${query}`));

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Plan Home",
    name: "Owner",
    email: "owner@example.com",
    password: "an owner password long",
    currency: "INR",
  });
  const inv = await owner.req("POST", "/api/members/invitations", { email: "m@example.com", role: "member" });
  const token = owner.json<{ path: string }>(inv).path.split("token=")[1] as string;
  member = new Client(app);
  await member.req("POST", "/api/auth/accept-invitation", {
    token,
    name: "Mia",
    password: "a perfectly long password",
  });

  const mk = async (name: string, kind: string, balance: string, extra: Record<string, unknown> = {}) =>
    owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name,
        kind,
        currency: "INR",
        openingBalanceMinor: balance,
        openingDate: "2020-01-01",
        ...extra,
      }),
    ).account.id;
  const bank = await mk("Salary account", "bank", "600000");
  const vault = await mk("Private savings", "bank", "5000000", { visibility: "private" });

  // three full months of 100,000 in and 60,000 out
  for (const n of [1, 2, 3]) {
    await owner.req("POST", "/api/transactions", {
      accountId: bank,
      postedOn: inMonthsAgo(n, 3),
      amountMinor: "10000000",
      payee: "Salary",
      memo: "",
    });
    await owner.req("POST", "/api/transactions", {
      accountId: bank,
      postedOn: inMonthsAgo(n, 12),
      amountMinor: "-6000000",
      payee: "Living costs",
      memo: "",
    });
  }
  // money only the owner can see
  await owner.req("POST", "/api/transactions", {
    accountId: vault,
    postedOn: inMonthsAgo(1, 20),
    amountMinor: "-900000",
    payee: "Secret",
    memo: "",
  });

  await owner.req("POST", "/api/ledger/policies", {
    name: "Term plan",
    kind: "term",
    coverMinor: "500000000",
    premiumMinor: "100000",
    frequency: "annual",
    nominee: "Asha",
  });
  await owner.req("POST", "/api/ledger/policies", {
    name: "Family health",
    kind: "health",
    coverMinor: "50000000",
  });
  await owner.req("POST", "/api/ledger/holdings", {
    name: "Coins",
    kind: "gold",
    quantity: 20,
    unit: "g",
    rateKey: "gold-24k",
  });
  await owner.req("PUT", "/api/ledger/holding-rates", { rateKey: "gold-24k", rateMinor: "700000" });
  await owner.req("POST", "/api/people", { name: "Kid", relationship: "son" });
});

afterAll(async () => {
  await close();
});

describe("the plan", () => {
  it("is built from the person's own history, cover and holdings", async () => {
    const p = await plan(owner, "?months=120");
    expect(p.plan.horizonMonths).toBe(120);
    expect(p.plan.today.monthlyIncomeMinor).toBe("10000000");
    // 60,000 a month plus the private 9,000 averaged over three months is only seen by the owner
    expect(BigInt(p.plan.today.monthlyExpenseMinor)).toBeGreaterThan(6_000_000n);
    expect(p.plan.today.liquidMinor).not.toBe("0");
    expect(p.basedOn.dependants).toBeGreaterThanOrEqual(1);
    // 20 g of gold at 7,000.00 a gram is in the "gold" class
    expect(p.plan.allocation.current.gold).toBeGreaterThan(0);
    expect(p.disclaimer).toMatch(/not personalised investment advice/i);
  });

  it("ignores what the person cannot see", async () => {
    const mine = await plan(owner, "?months=60");
    const theirs = await plan(member, "?months=60");
    expect(BigInt(mine.plan.today.monthlyExpenseMinor)).toBeGreaterThan(
      BigInt(theirs.plan.today.monthlyExpenseMinor),
    );
    expect(theirs.plan.today.monthlyExpenseMinor).toBe("6000000");
    expect(BigInt(mine.plan.today.liquidMinor)).toBeGreaterThan(BigInt(theirs.plan.today.liquidMinor));
  });

  it("reads the cover: term cover short of twelve years of income is a gap, health is checked, nominee present", async () => {
    const p = await plan(owner, "?months=120");
    const by = new Map(p.plan.protection.map((c) => [c.id, c.status]));
    expect(by.get("term")).toBe("gap"); // 50,00,000 against 12 x 12,00,000
    expect(by.get("nominees")).toBe("gap"); // the health policy has none
    expect(by.get("will")).toBe("gap");
    expect(p.plan.steps.map((s) => s.id)).toContain("term");
  });

  it("a longer span ends higher and holds more equity in the model mix", async () => {
    const short = await plan(owner, "?months=36");
    const long = await plan(owner, "?months=300");
    expect(BigInt(long.plan.atHorizon.nominalMinor)).toBeGreaterThan(
      BigInt(short.plan.atHorizon.nominalMinor),
    );
    expect(long.plan.allocation.target.equity ?? 0).toBeGreaterThan(short.plan.allocation.target.equity ?? 0);
    expect(long.plan.projection.at(-1)?.month).toBe(300);
  });

  it("uses the person's own assumptions, and tries others without saving them", async () => {
    const base = await plan(owner, "?months=120");
    const bold = await plan(
      owner,
      `?months=120&assumptions=${encodeURIComponent(JSON.stringify({ returns: { equity: 20 } }))}`,
    );
    expect(BigInt(bold.plan.atHorizon.nominalMinor)).toBeGreaterThan(
      BigInt(base.plan.atHorizon.nominalMinor),
    );
    // not saved
    expect((await plan(owner, "?months=120")).assumptions.returns.equity).toBe(12);

    await owner.req("PUT", "/api/preferences/plan.assumptions", { value: { inflationPct: 3 } });
    const saved = await plan(owner, "?months=120");
    expect(saved.assumptions.inflationPct).toBe(3);
    expect(BigInt(saved.plan.atHorizon.realMinor)).toBeGreaterThan(BigInt(base.plan.atHorizon.realMinor));
  });

  it("clamps silly assumptions and spans", async () => {
    const p = await plan(
      owner,
      `?months=900&assumptions=${encodeURIComponent(JSON.stringify({ inflationPct: 9999, returns: { equity: -500 } }))}`,
    );
    expect(p.assumptions.inflationPct).toBe(20);
    expect(p.assumptions.returns.equity).toBe(-5);
    expect((await owner.req("GET", "/api/plan?months=901")).statusCode).toBe(400);
  });

  it("needs a signed-in person", async () => {
    expect((await new Client(app).req("GET", "/api/plan")).statusCode).toBe(401);
  });
});

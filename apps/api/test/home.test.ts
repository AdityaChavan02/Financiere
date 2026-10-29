import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let member: Client;
let shared = "";
let secret = "";
let groceries = "";
const ymd = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};
const today = ymd(0);
const month = today.slice(0, 7);

interface Home {
  overview: {
    receivedMinor: string;
    spentMinor: string;
    totalSpentMinor: string;
    otherBillsToPayMinor: string;
    savedMinor: string;
    stillToPayMinor: string;
    basis: "budget" | "income";
    envelopeMinor: string;
    leftToSpendMinor: string;
    outsideBudgetsMinor: string;
  };
  comingUp: {
    windows: Record<"d7" | "d30" | "d60", { payMinor: string; receiveMinor: string; count: number }>;
    items: { name: string; inDays: number }[];
  };
  insights: { id: string; tone: string; evidence: string }[];
  setup: { steps: { id: string; done: boolean }[] };
}
const home = async (c: Client) => c.json<Home>(await c.req("GET", "/api/home"));

async function tx(c: Client, accountId: string, amount: string, payee: string, categoryId?: string) {
  const r = await c.req("POST", "/api/transactions", {
    accountId,
    postedOn: today,
    amountMinor: amount,
    payee,
    memo: "",
    ...(categoryId ? { categoryId } : {}),
  });
  expect(r.statusCode).toBe(201);
}

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Home Home",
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
  const mk = async (name: string, extra: Record<string, unknown>) =>
    owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name,
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2026-01-01",
        ...extra,
      }),
    ).account.id;
  shared = await mk("Joint", {});
  secret = await mk("Secret", { visibility: "private" });
  const cats = owner.json<{ categories: { id: string; name: string }[] }>(
    await owner.req("GET", "/api/categories"),
  ).categories;
  groceries = (cats.find((c) => c.name === "Groceries") as { id: string }).id;
});

afterAll(async () => {
  await close();
});

describe("a new household", () => {
  it("shows an empty overview and a setup checklist with nothing done", async () => {
    const h = await home(owner);
    expect(h.overview.receivedMinor).toBe("0");
    expect(h.overview.basis).toBe("income");
    const done = h.setup.steps.filter((s) => s.done).map((s) => s.id);
    expect(done).toEqual(["account", "family"]);
  });
});

describe("money overview", () => {
  it("adds up what came in and went out, and budget less spent less bills still to pay is left to spend", async () => {
    await tx(owner, shared, "100000", "Salary");
    await tx(owner, shared, "-20000", "Weekly shop", groceries);
    await owner.req("PUT", "/api/budgets", { month, categoryId: groceries, amountMinor: "50000" });

    const due = ymd(3);
    const r = await owner.req("POST", "/api/recurring", {
      name: "Broadband",
      kind: "bill",
      accountId: shared,
      amountMinor: "4000",
      frequency: "monthly",
      dayOfMonth: Number(due.slice(8)),
      // started long enough ago that last cycle exists whatever day of the month it is today
      startsOn: ymd(-40),
      notifyDays: 5,
    });
    expect(r.statusCode).toBe(201);

    const h = await home(owner);
    expect(h.overview.receivedMinor).toBe("100000");
    expect(h.overview.spentMinor).toBe("20000");
    expect(h.overview.totalSpentMinor).toBe("20000");
    expect(h.overview.savedMinor).toBe("80000");
    expect(h.overview.basis).toBe("budget");
    expect(h.overview.envelopeMinor).toBe("50000");
    // the broadband bill has no category, so it is not part of any budget: it is reported beside the figure
    // (last cycle's bill is still unpaid and owed now; this cycle's counts if it falls this month)
    const owed = 4000n + (due.slice(0, 7) === month ? 4000n : 0n);
    expect(h.overview.stillToPayMinor).toBe("0");
    expect(h.overview.otherBillsToPayMinor).toBe(owed.toString());
    expect(h.overview.leftToSpendMinor).toBe("30000");
  });

  it("with no budget, left to spend is what came in less what is spent and what is still to pay", async () => {
    await owner.req("PUT", "/api/budgets", { month, categoryId: groceries, amountMinor: "0" });
    const h = await home(owner);
    expect(h.overview.basis).toBe("income");
    expect(h.overview.envelopeMinor).toBe("100000");
    expect(h.overview.spentMinor).toBe("20000");
    const owed = BigInt(h.overview.stillToPayMinor);
    expect(owed).toBeGreaterThanOrEqual(4000n);
    expect(h.overview.leftToSpendMinor).toBe((100000n - 20000n - owed).toString());
    await owner.req("PUT", "/api/budgets", { month, categoryId: groceries, amountMinor: "50000" });
  });

  it("with budgets, money spent in a category that has no budget comes off what is left too, not just uncategorised spending", async () => {
    const before = await home(owner);
    expect(before.overview.basis).toBe("budget");
    const gym = owner.json<{ id: string }>(
      await owner.req("POST", "/api/categories", { name: "Gym fees", kind: "expense", parentId: null }),
    ).id;
    const posted = await owner.req("POST", "/api/transactions", {
      accountId: shared,
      postedOn: today,
      amountMinor: "-30000",
      payee: "Gym",
      memo: "",
      categoryId: gym,
    });
    expect(posted.statusCode).toBe(201);
    const after = await home(owner);
    // clean up first, so a failing check below cannot leave the figures other tests rely on changed
    const id = owner.json<{ transaction: { id: string } }>(posted).transaction.id;
    await owner.req("DELETE", `/api/transactions/${id}`);
    expect(BigInt(after.overview.outsideBudgetsMinor) - BigInt(before.overview.outsideBudgetsMinor)).toBe(
      30000n,
    );
    expect(BigInt(before.overview.leftToSpendMinor) - BigInt(after.overview.leftToSpendMinor)).toBe(30000n);
  });

  it("counts only what the viewer can see", async () => {
    await tx(owner, secret, "-70000", "Hidden purchase");
    expect((await home(owner)).overview.totalSpentMinor).toBe("90000");
    expect((await home(member)).overview.totalSpentMinor).toBe("20000");
  });
});

describe("coming up", () => {
  it("groups upcoming payments into 7, 30 and 60 day windows", async () => {
    const due40 = ymd(40);
    await owner.req("POST", "/api/recurring", {
      name: "Annual cover",
      kind: "bill",
      accountId: shared,
      amountMinor: "90000",
      frequency: "annual",
      monthOfYear: Number(due40.slice(5, 7)),
      dayOfMonth: Number(due40.slice(8)),
      startsOn: ymd(-300),
    });
    const h = await home(owner);
    const names7 = h.comingUp.items.filter((i) => i.inDays <= 7).map((i) => i.name);
    expect(names7).toContain("Broadband");
    expect(BigInt(h.comingUp.windows.d7.payMinor)).toBeGreaterThanOrEqual(4000n);
    expect(BigInt(h.comingUp.windows.d60.payMinor)).toBeGreaterThanOrEqual(
      BigInt(h.comingUp.windows.d30.payMinor),
    );
    expect(h.comingUp.items.find((i) => i.name === "Annual cover")?.inDays).toBe(40);
    expect(BigInt(h.comingUp.windows.d30.payMinor)).toBeLessThan(BigInt(h.comingUp.windows.d60.payMinor));
  });
});

describe("insights", () => {
  it("flags a budget that is over, with the evidence for it", async () => {
    await tx(owner, shared, "-40000", "Big shop", groceries);
    const h = await home(owner);
    const over = h.insights.find((i) => i.id === "budget-over");
    expect(over?.tone).toBe("watch");
    expect(over?.evidence).toMatch(/budget/i);
  });

  it("mentions uncategorised transactions and every insight carries evidence", async () => {
    await tx(owner, shared, "-100", "Mystery");
    const h = await home(owner);
    expect(h.insights.some((i) => i.id === "uncategorised")).toBe(true);
    for (const i of h.insights) expect(i.evidence.length).toBeGreaterThan(5);
  });
});

describe("setup checklist", () => {
  it("ticks off what has been done", async () => {
    const steps = (await home(owner)).setup.steps;
    const done = (id: string) => steps.find((s) => s.id === id)?.done;
    expect(done("account")).toBe(true);
    expect(done("transactions")).toBe(true);
    expect(done("budget")).toBe(true);
    expect(done("bill")).toBe(true);
    expect(done("goal")).toBe(false);
    expect(done("family")).toBe(true);
  });

  it("needs a signed-in person", async () => {
    expect((await new Client(app).req("GET", "/api/home")).statusCode).toBe(401);
  });
});

describe("dashboard category totals", () => {
  it("reports what lies beyond the largest twelve categories so the parts add up", async () => {
    // the chart rolls categories up to their top level, so spread the spending over 14 separate top-level ones
    const made: { id: string }[] = [];
    for (let i = 0; i < 14; i++)
      made.push(
        owner.json<{ id: string }>(
          await owner.req("POST", "/api/categories", {
            name: `Spread top ${i}`,
            kind: "expense",
            parentId: null,
          }),
        ),
      );
    for (const [i, c] of made.entries()) await tx(owner, shared, String(-(100 + i)), `Spread ${i}`, c.id);
    const d = owner.json<{
      cashflow: { month: string; expenseMinor: string }[];
      spendingByCategory: { totalMinor: string }[];
      spendingOtherMinor: string;
    }>(await owner.req("GET", "/api/reports/dashboard"));
    const listed = d.spendingByCategory.reduce((t, c) => t + BigInt(c.totalMinor), 0n);
    const month = d.cashflow[d.cashflow.length - 1];
    expect(listed + BigInt(d.spendingOtherMinor)).toBe(BigInt(month?.expenseMinor ?? "0"));
    expect(BigInt(d.spendingOtherMinor)).toBeGreaterThan(0n);
  });
});

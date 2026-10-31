import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let savings = "";
let other = "";
const today = new Date().toLocaleDateString("en-CA");

interface GoalOut {
  id: string;
  state: string;
  status: string;
  percent: number;
  backingMinor: string;
  remainingMinor: string;
  consumedMinor: string;
  requiredMonthlyMinor: string | null;
  paceMinor: string;
  accounts: { accountId: string; backingMinor: string; allocatedMinor: string | null }[];
  openPledges: { id: string }[];
}

async function account(name: string, balance: string, kind = "bank", currency = "INR") {
  const r = await c.req("POST", "/api/accounts", {
    name,
    kind,
    currency,
    openingBalanceMinor: balance,
    openingDate: "2026-01-01",
  });
  return c.json<{ account: { id: string } }>(r).account.id;
}
async function goal(id: string) {
  return c.json<{ goal: GoalOut }>(await c.req("GET", `/api/goals/${id}`)).goal;
}
async function create(body: Record<string, unknown>) {
  return c.req("POST", "/api/goals", { targetMinor: "100000", accounts: [{ accountId: savings }], ...body });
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
  savings = await account("Savings", "100000");
  other = await account("Second", "50000");
});
afterAll(async () => close());

describe("goals", () => {
  it("claims a whole account for one live goal only, and releases it when archived", async () => {
    const first = await create({ name: "Holiday" });
    expect(first.statusCode).toBe(201);
    const clash = await create({ name: "Laptop" });
    expect(clash.statusCode).toBe(409);
    expect(c.json<{ error: { message: string } }>(clash).error.message).toContain("Holiday");

    const id = c.json<{ id: string }>(first).id;
    expect((await c.req("POST", `/api/goals/${id}/archive`, {})).statusCode).toBe(200);
    expect((await create({ name: "Laptop" })).statusCode).toBe(201);
    // restoring Holiday now clashes with Laptop's claim
    expect((await c.req("POST", `/api/goals/${id}/unarchive`, {})).statusCode).toBe(409);
  });

  it("shares an over-earmarked account pro rata and never over-claims", async () => {
    const acc = await account("Shared", "100000");
    const a = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "A",
        targetMinor: "500000",
        accounts: [{ accountId: acc, allocatedMinor: "60000" }],
      }),
    ).id;
    const b = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "B",
        targetMinor: "500000",
        accounts: [{ accountId: acc, allocatedMinor: "90000" }],
      }),
    ).id;
    const ga = await goal(a);
    const gb = await goal(b);
    // 150,000 earmarked on 100,000: 60/150 and 90/150 of the balance
    expect(ga.backingMinor).toBe("40000");
    expect(gb.backingMinor).toBe("60000");
    expect(BigInt(ga.backingMinor) + BigInt(gb.backingMinor)).toBeLessThanOrEqual(100000n);
  });

  it("splits one account's recent saving between the goals on it, so none is judged on all of it", async () => {
    const acc = await account("Pair", "0");
    const mk = async (name: string) =>
      c.json<{ id: string }>(
        await c.req("POST", "/api/goals", {
          name,
          targetMinor: "900000",
          accounts: [{ accountId: acc, allocatedMinor: "10000" }],
        }),
      ).id;
    const a = await mk("Pair A");
    const b = await mk("Pair B");
    await c.req("POST", "/api/transactions", {
      accountId: acc,
      postedOn: today,
      amountMinor: "60000",
      payee: "Saved",
    });
    // 60,000 over 90 days is 20,000 a month for the account, 10,000 each
    expect((await goal(a)).paceMinor).toBe("10000");
    expect((await goal(b)).paceMinor).toBe("10000");
  });

  it("reports progress, a required monthly amount, and whether the pace reaches the date", async () => {
    const acc = await account("Fund", "20000");
    const date = new Date(Date.now() + 100 * 86_400_000).toLocaleDateString("en-CA");
    const id = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "Trip",
        targetMinor: "50000",
        targetDate: date,
        accounts: [{ accountId: acc }],
      }),
    ).id;
    let g = await goal(id);
    expect(g.percent).toBe(40);
    expect(g.remainingMinor).toBe("30000");
    expect(BigInt(g.requiredMonthlyMinor as string)).toBeGreaterThan(0n);
    expect(g.status).toBe("behind"); // no deposits yet

    // saving 30,000 in the last 90 days is a pace of 10,000/month, enough for 30,000 in ~3.3 months
    await c.req("POST", "/api/transactions", {
      accountId: acc,
      postedOn: today,
      amountMinor: "30000",
      payee: "Salary top-up",
    });
    g = await goal(id);
    expect(g.paceMinor).toBe("10000");
    expect(g.remainingMinor).toBe("0");
    expect(g.status).toBe("reached");
    expect(g.percent).toBe(100);
  });

  it("refuses another currency, a non-fundable account, and a target below what was spent", async () => {
    const usd = await account("USD saver", "1000", "bank", "USD");
    const loan = await account("Loan", "-1000", "loan");
    expect((await create({ name: "Cur", accounts: [{ accountId: usd }] })).statusCode).toBe(400);
    expect((await create({ name: "Loanish", accounts: [{ accountId: loan }] })).statusCode).toBe(400);
    expect((await create({ name: "Zero", targetMinor: "0" })).statusCode).toBe(400);
  });

  it("spends from a goal: the earmark shrinks, progress keeps the used amount, and limits hold", async () => {
    const acc = await account("Spend", "80000");
    const id = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "Sofa",
        targetMinor: "100000",
        accounts: [{ accountId: acc, allocatedMinor: "70000" }],
      }),
    ).id;
    expect(
      (await c.req("POST", `/api/goals/${id}/consume`, { amountMinor: "90000", accountId: acc })).statusCode,
    ).toBe(409);
    expect(
      (await c.req("POST", `/api/goals/${id}/consume`, { amountMinor: "30000", accountId: acc })).statusCode,
    ).toBe(200);
    const g = await goal(id);
    expect(g.consumedMinor).toBe("30000");
    expect(g.accounts[0]?.allocatedMinor).toBe("40000");
    expect(g.percent).toBe(70); // 40,000 still set aside + 30,000 already spent of 100,000
    // the target cannot drop below what has been spent
    expect((await c.req("PATCH", `/api/goals/${id}`, { targetMinor: "20000" })).statusCode).toBe(409);
  });

  it("walks the lifecycle and snapshots a completed goal", async () => {
    const acc = await account("Life", "50000");
    const id = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "Cycle",
        targetMinor: "50000",
        accounts: [{ accountId: acc }],
      }),
    ).id;
    expect((await c.req("POST", `/api/goals/${id}/resume`, {})).statusCode).toBe(409); // not paused
    expect((await c.req("POST", `/api/goals/${id}/pause`, {})).statusCode).toBe(200);
    expect((await c.req("POST", `/api/goals/${id}/resume`, {})).statusCode).toBe(200);
    expect((await c.req("POST", `/api/goals/${id}/complete`, {})).statusCode).toBe(200);
    // later spending from the account does not change a completed goal's history
    await c.req("POST", "/api/transactions", {
      accountId: acc,
      postedOn: today,
      amountMinor: "-20000",
      payee: "Spent",
    });
    const g = await goal(id);
    expect(g.state).toBe("completed");
    expect(g.backingMinor).toBe("50000");
    expect((await c.req("POST", `/api/goals/${id}/reopen`, {})).statusCode).toBe(200);
    expect((await goal(id)).state).toBe("active");

    const reserve = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "Emergency",
        kind: "maintained",
        targetMinor: "10000",
        accounts: [{ accountId: other, allocatedMinor: "10000" }],
      }),
    ).id;
    expect((await c.req("POST", `/api/goals/${reserve}/complete`, {})).statusCode).toBe(409);
  });
});

describe("pledges", () => {
  it("settles against a real deposit within tolerance, once, and refuses duplicates", async () => {
    const acc = await account("Pledged", "0");
    const id = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "Pledge goal",
        targetMinor: "100000",
        accounts: [{ accountId: acc }],
      }),
    ).id;
    const p = await c.req("POST", `/api/goals/${id}/pledges`, { accountId: acc, amountMinor: "20000" });
    expect(p.statusCode).toBe(201);
    expect(
      (await c.req("POST", `/api/goals/${id}/pledges`, { accountId: acc, amountMinor: "20000" })).statusCode,
    ).toBe(409);
    expect((await goal(id)).openPledges).toHaveLength(1);

    // a deposit far from the pledged amount does not settle it
    await c.req("POST", "/api/transactions", {
      accountId: acc,
      postedOn: today,
      amountMinor: "5000",
      payee: "small",
    });
    expect((await goal(id)).openPledges).toHaveLength(1);

    await c.req("POST", "/api/transactions", {
      accountId: acc,
      postedOn: today,
      amountMinor: "20050",
      payee: "transfer in",
    });
    const after = await goal(id);
    expect(after.openPledges).toHaveLength(0);
    const row = await app.pool.query("SELECT status FROM goal_pledges WHERE goal_id = $1", [id]);
    expect(row.rows[0]?.status).toBe("matched");

    // a second pledge cannot reuse the same deposit
    const second = c.json<{ id: string }>(
      await c.req("POST", `/api/goals/${id}/pledges`, { accountId: acc, amountMinor: "20000" }),
    ).id;
    expect(await goal(id).then((g) => g.openPledges.some((x) => x.id === second))).toBe(true);
  });
});

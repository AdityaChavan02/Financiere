import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** The home screen, the insights and the bell all say the same thing about what is overdue. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Due",
    name: "Owner",
    email: "due@example.com",
    password: "a long due password",
    currency: "INR",
  });
  const acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2020-01-01",
    }),
  ).account.id;
  for (const [name, ago] of [
    ["Broadband", 5],
    ["Water", 9],
  ] as const) {
    const due = day(-ago);
    const r = await c.req("POST", "/api/recurring", {
      name,
      kind: "bill",
      accountId: acct,
      amountMinor: "150000",
      frequency: "monthly",
      dayOfMonth: Number(due.slice(8)),
      startsOn: day(-ago - 1),
      notifyDays: 5,
    });
    expect(r.statusCode, r.body).toBe(201);
  }
});
afterAll(async () => close());

describe("one definition of overdue", () => {
  it("counts the same late bills on the home screen, in the insights and in the bell", async () => {
    const home = c.json<{ overview: { overdueCount: number; overdueMinor: string } }>(
      await c.req("GET", "/api/home"),
    ).overview;
    expect(home.overdueCount).toBeGreaterThanOrEqual(2);

    const insight = c
      .json<{ insights: { id: string; title: string; detail: string }[] }>(
        await c.req("GET", "/api/insights"),
      )
      .insights.find((i) => i.id === "overdue");
    expect(insight?.title).toMatch(new RegExp(`^${home.overdueCount} bills are overdue`));

    const bell = c.json<{ items: { key: string; kind: string }[] }>(
      await c.req("GET", "/api/notifications"),
    ).items;
    expect(bell.filter((i) => i.kind === "bill" && i.key.endsWith(":overdue"))).toHaveLength(
      home.overdueCount,
    );
  }, 60_000);

  it("a repeating reminder left undone for months moves to its next real date, not one step on", async () => {
    const r = await c.req("POST", "/api/reminders", {
      title: "Pay maid",
      dueOn: day(-100),
      repeat: "monthly",
    });
    expect(r.statusCode).toBe(201);
    const id = c.json<{ id: string }>(r).id;
    expect((await c.req("POST", `/api/reminders/${id}/done`, {})).statusCode).toBe(200);
    const next = c
      .json<{ reminders: { id: string; dueOn: string }[] }>(await c.req("GET", "/api/reminders"))
      .reminders.find((x) => x.id === id);
    expect(next && next.dueOn > day(0) && next.dueOn <= day(31)).toBe(true);
  }, 60_000);
});

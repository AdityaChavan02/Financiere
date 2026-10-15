import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let member: Client;
let goalId = "";
let secretGoalId = "";
const ymd = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

interface Pot {
  id: string;
  name: string;
  state: string;
  percent: number;
  savedMinor: string;
  remainingMinor: string;
  neededPerMonthMinor: string | null;
  extraPerMonthMinor: string;
}

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Pots Home",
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

  const mk = async (name: string, extra: Record<string, unknown> = {}) =>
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
  const open = await mk("Savings");
  const hidden = await mk("Private savings", { visibility: "private" });
  goalId = owner.json<{ id: string }>(
    await owner.req("POST", "/api/goals", {
      name: "Wedding",
      targetMinor: "50000000",
      accounts: [{ accountId: open }],
    }),
  ).id;
  secretGoalId = owner.json<{ id: string }>(
    await owner.req("POST", "/api/goals", {
      name: "Secret surprise",
      targetMinor: "9000000",
      accounts: [{ accountId: hidden }],
    }),
  ).id;
});

afterAll(async () => {
  await close();
});

const potsOf = async (c: Client, id: string) =>
  c.json<{
    pots: Pot[];
    summary: { potTargetsMinor: string; potSavedMinor: string; unplannedMinor: string };
  }>(await c.req("GET", `/api/goals/${id}/pots`));

describe("pots inside a goal", () => {
  let venue = "";
  let jewellery = "";

  it("divides a goal into smaller targets with dates and shows how much is unplanned", async () => {
    venue = owner.json<{ id: string }>(
      await owner.req("POST", `/api/goals/${goalId}/pots`, {
        name: "Venue",
        targetMinor: "20000000",
        targetDate: ymd(120),
      }),
    ).id;
    jewellery = owner.json<{ id: string }>(
      await owner.req("POST", `/api/goals/${goalId}/pots`, {
        name: "Jewellery",
        targetMinor: "15000000",
        targetDate: ymd(-5),
      }),
    ).id;
    const r = await potsOf(owner, goalId);
    expect(r.pots).toHaveLength(2);
    expect(r.summary.potTargetsMinor).toBe("35000000");
    expect(r.summary.unplannedMinor).toBe("15000000");
  });

  it("tracks what is in each pot and what each needs a month", async () => {
    expect(
      (await owner.req("POST", `/api/goal-pots/${venue}/entries`, { amountMinor: "5000000" })).statusCode,
    ).toBe(201);
    const r = await potsOf(owner, goalId);
    const v = r.pots.find((p) => p.id === venue);
    expect(v?.savedMinor).toBe("5000000");
    expect(v?.remainingMinor).toBe("15000000");
    expect(v?.percent).toBe(25);
    // about four months left
    expect(BigInt(v?.neededPerMonthMinor ?? "0")).toBeGreaterThan(3_000_000n);
  });

  it("ranks the pot that is overdue, then the biggest gap, first", async () => {
    const r = await potsOf(owner, goalId);
    expect(r.pots[0]?.id).toBe(jewellery);
    expect(r.pots[0]?.state).toBe("overdue");
    const all = owner.json<{ pots: Pot[] }>(await owner.req("GET", "/api/pots")).pots;
    expect(all[0]?.id).toBe(jewellery);
  });

  it("will not take out more than is in a pot, even at the same moment", async () => {
    const out = await Promise.all([
      owner.req("POST", `/api/goal-pots/${venue}/entries`, { amountMinor: "-3000000" }),
      owner.req("POST", `/api/goal-pots/${venue}/entries`, { amountMinor: "-3000000" }),
    ]);
    expect(out.map((o) => o.statusCode).sort()).toEqual([201, 400]);
    expect((await potsOf(owner, goalId)).pots.find((p) => p.id === venue)?.savedMinor).toBe("2000000");
  });

  it("can be renamed, re-dated or have its date cleared, and removed", async () => {
    expect(
      (await owner.req("PATCH", `/api/goal-pots/${venue}`, { name: "Venue and decor", targetDate: null }))
        .statusCode,
    ).toBe(200);
    const v = (await potsOf(owner, goalId)).pots.find((p) => p.id === venue);
    expect(v?.name).toBe("Venue and decor");
    expect(v?.neededPerMonthMinor).toBeNull();
    expect((await owner.req("DELETE", `/api/goal-pots/${jewellery}`)).statusCode).toBe(200);
    expect((await potsOf(owner, goalId)).pots).toHaveLength(1);
  });
});

describe("privacy and roles", () => {
  it("a goal that draws on a private account, and its pots, are invisible to others", async () => {
    const created = await owner.req("POST", `/api/goals/${secretGoalId}/pots`, {
      name: "Ring",
      targetMinor: "100000",
    });
    expect(created.statusCode).toBe(201);
    expect((await member.req("GET", `/api/goals/${secretGoalId}/pots`)).statusCode).toBe(404);
    expect(
      (await member.req("POST", `/api/goals/${secretGoalId}/pots`, { name: "x", targetMinor: "1" }))
        .statusCode,
    ).toBe(404);
    const names = member
      .json<{ pots: { name: string }[] }>(await member.req("GET", "/api/pots"))
      .pots.map((p) => p.name);
    expect(names).not.toContain("Ring");
  });

  it("rejects a zero target", async () => {
    const r = await owner.req("POST", `/api/goals/${goalId}/pots`, { name: "Nothing", targetMinor: "0" });
    expect(r.statusCode).toBe(400);
  });
});

describe("terms and assumptions are personal settings", () => {
  it("stores what a person calls a pot", async () => {
    expect((await owner.req("PUT", "/api/preferences/terms", { value: { pot: "Chest" } })).statusCode).toBe(
      200,
    );
    expect(
      owner.json<{ value: { pot: string } }>(await owner.req("GET", "/api/preferences/terms")).value.pot,
    ).toBe("Chest");
  });
});

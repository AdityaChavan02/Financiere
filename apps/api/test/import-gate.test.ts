import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * The server runs the balance gate on every import commit. A statement whose balances do not add up is refused and
 * nothing is written; one with no balance column is written and labelled unverified.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let accountId = "";

beforeAll(async () => {
  ({ app, close } = await freshApp());
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Gate Home",
    name: "Asha",
    email: "asha.gate@example.com",
    password: "correct-horse-battery",
    currency: "INR",
  });
  const a = owner.json<{ account: { id: string } }>(
    await owner.req("POST", "/api/accounts", {
      name: "Savings",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "1000000",
      openingDate: "2026-03-31",
    }),
  );
  accountId = a.account.id;
});
afterAll(async () => {
  await close();
});

// opens at 10,000.00; -450.00, +50,000.00, -15,000.00 with the balance printed after each row
const rows = (balances: (string | null)[]) => [
  { line: 2, date: "2026-04-01", description: "ZOMATO", reference: "", amountMinor: "-45000", balanceMinor: balances[0] },
  { line: 3, date: "2026-04-02", description: "SALARY", reference: "", amountMinor: "5000000", balanceMinor: balances[1] },
  { line: 4, date: "2026-04-03", description: "ATM", reference: "", amountMinor: "-1500000", balanceMinor: balances[2] },
];
const commit = (body: Record<string, unknown>) =>
  owner.req("POST", "/api/import/commit", { accountId, filename: "statement.csv", ...body });

describe("import gate", () => {
  it("refuses a statement whose balance column does not add up, names the line, and writes nothing", async () => {
    const broken = rows(["955000", "1955000", "455000"]); // the salary row's balance is wrong
    const res = await commit({ rows: broken });
    expect(res.statusCode).toBe(422);
    const body = owner.json<{ error: { code: string; message: string; details?: { line: number } } }>(res);
    expect(body.error.code).toBe("does_not_add_up");
    expect(body.error.message).toContain("line 3");
    expect(body.error.details?.line).toBe(3);

    const list = owner.json<{ batches: unknown[] }>(await owner.req("GET", "/api/import/batches"));
    expect(list.batches).toHaveLength(0);
  });

  it("writes a statement that adds up to the rupee, and records it as verified with its period and balances", async () => {
    const res = await commit({ rows: rows(["955000", "5955000", "4455000"]) });
    expect(res.statusCode).toBe(201);
    expect(owner.json<{ verification: string; imported: number }>(res)).toMatchObject({
      verification: "verified",
      imported: 3,
    });
    const batch = owner
      .json<{ batches: { verification: string; periodFrom: string; periodTo: string }[] }>(
        await owner.req("GET", "/api/import/batches"),
      )
      .batches[0];
    expect(batch).toMatchObject({ verification: "verified", periodFrom: "2026-04-01", periodTo: "2026-04-03" });
  });

  it("accepts a blank balance cell in the middle of a statement: that row still moves the money", async () => {
    const res = await commit({
      rows: [
        { line: 2, date: "2026-04-05", description: "CHAI", reference: "", amountMinor: "-3000", balanceMinor: "4452000" },
        { line: 3, date: "2026-04-06", description: "BOOKS", reference: "", amountMinor: "-2000", balanceMinor: null },
        { line: 4, date: "2026-04-07", description: "TEA", reference: "", amountMinor: "-1000", balanceMinor: "4449000" },
      ],
    });
    expect(res.statusCode).toBe(201);
    expect(owner.json<{ verification: string }>(res).verification).toBe("verified");
  });

  it("writes a statement with no balance column, labelled unverified, rather than refusing it", async () => {
    const res = await commit({ rows: rows([null, null, null]) });
    expect(res.statusCode).toBe(201);
    expect(owner.json<{ verification: string }>(res).verification).toBe("unverified");
  });

  it("refuses a statement that states an opening balance its rows do not give", async () => {
    const res = await commit({
      rows: rows(["955000", "5955000", "4455000"]),
      statement: { openingMinor: "900000" },
    });
    expect(res.statusCode).toBe(422);
    expect(owner.json<{ error: { code: string } }>(res).error.code).toBe("does_not_add_up");
  });
});

describe("continuity across imports", () => {
  it("names the days no statement covers between two imports of the same account", async () => {
    const acct = owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name: "Second savings",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2026-03-31",
      }),
    );
    const first = await owner.req("POST", "/api/import/commit", {
      accountId: acct.account.id,
      filename: "first-half.csv",
      rows: [
        { line: 2, date: "2026-04-01", description: "A", reference: "", amountMinor: "-10000", balanceMinor: "990000" },
        { line: 3, date: "2026-04-14", description: "B", reference: "", amountMinor: "-10000", balanceMinor: "980000" },
      ],
    });
    expect(first.statusCode).toBe(201);
    const second = await owner.req("POST", "/api/import/commit", {
      accountId: acct.account.id,
      filename: "late-half.csv",
      rows: [
        { line: 2, date: "2026-04-20", description: "C", reference: "", amountMinor: "-5000", balanceMinor: "975000" },
        { line: 3, date: "2026-04-30", description: "D", reference: "", amountMinor: "-5000", balanceMinor: "970000" },
      ],
    });
    expect(second.statusCode).toBe(201);

    const c = owner.json<{ links: { kind: string; days?: number; from?: string; to?: string; message: string | null }[]; unverifiedCount: number }>(
      await owner.req("GET", `/api/import/continuity?accountId=${acct.account.id}`),
    );
    expect(c.links).toHaveLength(1);
    expect(c.links[0]).toMatchObject({ kind: "gap", days: 5, from: "2026-04-15", to: "2026-04-19" });
    expect(c.links[0]?.message).toContain("5 days from 2026-04-15 to 2026-04-19");
    expect(c.unverifiedCount).toBe(0);
  });
});

describe("repairs are kept on the record", () => {
  it("a statement imported after two repairs records the two repairs on its batch", async () => {
    const acct = owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name: "Repaired",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2026-03-31",
      }),
    );
    const res = await owner.req("POST", "/api/import/commit", {
      accountId: acct.account.id,
      filename: "repaired.csv",
      repairsApplied: 2,
      rows: [
        { line: 2, date: "2026-04-01", description: "A", reference: "", amountMinor: "-10000", balanceMinor: "990000" },
        { line: 3, date: "2026-04-02", description: "B", reference: "", amountMinor: "-10000", balanceMinor: "980000" },
      ],
    });
    expect(res.statusCode).toBe(201);
    const batch = owner
      .json<{ batches: { filename: string; repairsApplied: number }[] }>(await owner.req("GET", "/api/import/batches"))
      .batches.find((b) => b.filename === "repaired.csv");
    expect(batch?.repairsApplied).toBe(2);
  });
});

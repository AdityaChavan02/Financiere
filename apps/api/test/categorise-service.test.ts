import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { categoriseRows, learnChoice, toCategorizedBy } from "../src/categorise-service.js";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let householdId = "";
let userId = "";
const secret = "test-secret";

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  const reg = await c.req("POST", "/api/auth/register", {
    householdName: "Categorise",
    name: "Owner",
    email: "cat@example.com",
    password: "a long categorise password",
    currency: "INR",
  });
  expect(reg.statusCode).toBe(201);
  userId = (
    await app.pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", ["cat@example.com"])
  ).rows[0]?.id as string;
  await c.req("POST", "/api/accounts", {
    name: "Main",
    kind: "bank",
    currency: "INR",
    openingBalanceMinor: "0",
    openingDate: "2025-01-01",
  });
  householdId = (await app.pool.query<{ household_id: string }>("SELECT household_id FROM accounts LIMIT 1"))
    .rows[0]?.household_id as string;
});
afterAll(async () => close());

const nameOf = async (id: string | null) =>
  id === null
    ? null
    : ((await app.pool.query<{ name: string }>("SELECT name FROM categories WHERE id = $1", [id])).rows[0]
        ?.name ?? null);
const countCategories = async () =>
  Number(
    (await app.pool.query("SELECT count(*)::int AS n FROM categories WHERE household_id = $1", [householdId]))
      .rows[0]?.n,
  );

describe("categorising lines for a household", () => {
  const lines = [
    { narration: "UPI-SWIGGY-swiggy@ybl-412300000001-UPI", amountMinor: -45000n },
    { narration: "BIL/BPAY/BESCOM", amountMinor: -120000n },
    { narration: "NEFT-HDFCN52026123-ACME PAYROLL-SALARY", amountMinor: 8500000n },
    { narration: "ATM-CASH WDL-PUNE", amountMinor: -500000n },
    { narration: "UPI-RAHUL SHARMA-rahul@okhdfc-412300000002-UPI", amountMinor: -150000n },
    { narration: "REFUND AMAZON", amountMinor: 129900n },
  ];

  it("files common Indian spending with no setup, and puts back a built-in category the household has lost, once", async () => {
    const first = await categoriseRows(app.pool, householdId, userId, lines, { hintSecret: secret });
    expect(await Promise.all(first.map((o) => nameOf(o.categoryId)))).toEqual([
      "Food delivery",
      "Electricity",
      "Salary",
      "Cash withdrawal",
      null,
      "Purchase refunds",
    ]);
    expect(first.map((o) => o.provenance)).toEqual([
      "dictionary",
      "dictionary",
      "dictionary",
      "dictionary",
      null,
      "dictionary",
    ]);
    expect(first.every((o) => o.why.length > 0)).toBe(true);

    // an older household that never had these (or deleted them): they are made when first needed
    await app.pool.query(
      "DELETE FROM categories WHERE household_id = $1 AND name IN ('Food delivery', 'Electricity')",
      [householdId],
    );
    const before = await countCategories();
    const out = await categoriseRows(app.pool, householdId, userId, lines, { hintSecret: secret });
    expect(await countCategories()).toBe(before + 2);
    expect(await Promise.all(out.map((o) => nameOf(o.categoryId)))).toEqual([
      "Food delivery",
      "Electricity",
      "Salary",
      "Cash withdrawal",
      null,
      "Purchase refunds",
    ]);
    const parent = await app.pool.query<{ name: string }>(
      "SELECT p.name FROM categories c JOIN categories p ON p.id = c.parent_id WHERE c.id = $1",
      [out[0]?.categoryId],
    );
    expect(parent.rows[0]?.name).toBe("Food & dining");

    // and asking again makes nothing more
    const again = await categoriseRows(app.pool, householdId, userId, lines, { hintSecret: secret });
    expect(await countCategories()).toBe(before + 2);
    expect(again.map((o) => o.categoryId)).toEqual(out.map((o) => o.categoryId));
  });

  it("a choice the person made for a payee holds for every bank's way of writing it", async () => {
    const mine = (
      await c.req("POST", "/api/categories", { name: "Eating out", kind: "expense", parentId: null })
    ).json<{ id: string }>().id;
    expect(
      await learnChoice(
        app.pool,
        userId,
        householdId,
        "UPI-SWIGGY-swiggy@ybl-412300000001-UPI",
        mine,
        secret,
      ),
    ).toBe(true);
    const out = await categoriseRows(
      app.pool,
      householdId,
      userId,
      [
        { narration: "POS 437551XXXXXX1234 SWIGGY BANGALORE IN", amountMinor: -30000n },
        { narration: "UPI/DR/412300000009/SWIGGY LIMITED/YESB/swiggy@ybl/Payment", amountMinor: -52000n },
        { narration: "BUNDL TECHNOLOGIES PVT LTD", amountMinor: -19900n },
      ],
      { hintSecret: secret },
    );
    expect(out.map((o) => o.categoryId)).toEqual([mine, mine, mine]);
    expect(out.map((o) => o.provenance)).toEqual(["learned", "learned", "learned"]);
    expect(toCategorizedBy("learned")).toBe("learned");
    expect(toCategorizedBy("dictionary")).toBe("dictionary");
    expect(toCategorizedBy(null)).toBe("");
  });

  it("the household's own rules beat the dictionary", async () => {
    const dining = (
      await c.req("POST", "/api/categories", { name: "Zomato treats", kind: "expense", parentId: null })
    ).json<{ id: string }>().id;
    const rule = await c.req("POST", "/api/rules", {
      name: "Zomato",
      conditions: { match: "all", items: [{ field: "payee", op: "contains", value: "zomato" }] },
      actions: [{ type: "set_category", categoryId: dining }],
    });
    expect(rule.statusCode).toBe(201);
    const [out] = await categoriseRows(
      app.pool,
      householdId,
      userId,
      [
        {
          narration: "UPI-ZOMATO-zomato@ybl-412300000003-UPI",
          payee: "UPI-ZOMATO-zomato@ybl-412300000003-UPI",
          amountMinor: -60000n,
        },
      ],
      { hintSecret: secret },
    );
    expect(out).toMatchObject({ categoryId: dining, provenance: "rule" });
  });

  it("a learned choice of the wrong kind for the money's direction is not used", async () => {
    const salary = (
      await app.pool.query<{ id: string }>(
        "SELECT id FROM categories WHERE household_id = $1 AND name = 'Salary'",
        [householdId],
      )
    ).rows[0]?.id as string;
    await learnChoice(
      app.pool,
      userId,
      householdId,
      "UPI-OLAMONEY-olamoney@ybl-412300000004-UPI",
      salary,
      secret,
    );
    const [out] = await categoriseRows(
      app.pool,
      householdId,
      userId,
      [{ narration: "UPI-OLAMONEY-olamoney@ybl-412300000004-UPI", amountMinor: -10000n }],
      { hintSecret: secret },
    );
    expect(out?.categoryId === salary).toBe(false);
  });

  it("empty and zero-amount lines are safe", async () => {
    const out = await categoriseRows(
      app.pool,
      householdId,
      userId,
      [
        { narration: "", amountMinor: -100n },
        { narration: "UPI-SWIGGY-swiggy@ybl-412300000001-UPI", amountMinor: 0n },
      ],
      { hintSecret: secret },
    );
    expect(out.map((o) => o.categoryId)).toEqual([null, null]);
    expect(await categoriseRows(app.pool, householdId, userId, [], { hintSecret: secret })).toEqual([]);
  });
});

describe("provenance values the database accepts", () => {
  it("stores 'dictionary' and 'keyword' next to 'user' and 'rule', and nothing else", async () => {
    const acct = (
      await app.pool.query<{ id: string }>("SELECT id FROM accounts WHERE household_id = $1 LIMIT 1", [
        householdId,
      ])
    ).rows[0]?.id;
    for (const by of ["", "user", "rule", "dictionary", "keyword"])
      await app.pool.query(
        "INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, categorized_by) VALUES ($1, $2, current_date, -100, 'x', $3)",
        [householdId, acct, by],
      );
    await expect(
      app.pool.query(
        "INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, categorized_by) VALUES ($1, $2, current_date, -100, 'x', 'guess')",
        [householdId, acct],
      ),
    ).rejects.toThrow();
  });
});

describe("suggestions", () => {
  it("offer the dictionary's category with the reason", async () => {
    const r = await c.req("GET", "/api/suggest?payee=UPI-SWIGGY-swiggy%40ybl-412300000001-UPI&amount=-45000");
    expect(r.statusCode).toBe(200);
    const body = r.json<{ payee: string; categories: { name: string; reason: string }[] }>();
    expect(body.payee).toBe("Swiggy");
    expect(body.categories[0]).toMatchObject({ name: "Food delivery" });
    expect(body.categories[0]?.reason).toMatch(/Swiggy is usually Food delivery/);
  });
});

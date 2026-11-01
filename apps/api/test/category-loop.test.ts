import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { categoriseRows } from "../src/categorise-service.js";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";
let userId = "";
let householdId = "";
const secret = () => app.config.FIELD_ENCRYPTION_KEY ?? "";
const today = new Date().toLocaleDateString("en-CA");

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  const r = await c.req("POST", "/api/auth/register", {
    householdName: "Loop",
    name: "Owner",
    email: "loop@example.com",
    password: "a long loop password",
    currency: "INR",
  });
  expect(r.statusCode).toBe(201);
  acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "10000000",
      openingDate: "2025-01-01",
    }),
  ).account.id;
  const me = await app.pool.query<{ id: string; household_id: string }>(
    "SELECT id, household_id FROM users WHERE email = 'loop@example.com'",
  );
  userId = me.rows[0]?.id as string;
  householdId = me.rows[0]?.household_id as string;
});
afterAll(async () => close());

const category = async (name: string, kind = "expense") =>
  c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind, parentId: null })).id;
const tx = async (payee: string, amountMinor: string, extra: Record<string, unknown> = {}) =>
  c.json<{ transaction: { id: string } }>(
    await c.req("POST", "/api/transactions", {
      accountId: acct,
      postedOn: today,
      amountMinor,
      payee,
      ...extra,
    }),
  ).transaction.id;
const blank = async (payee: string, amountMinor: string) =>
  (
    await app.pool.query<{ id: string }>(
      `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, categorized_by)
       VALUES ($1, $2, $3, $4, $5, '', '') RETURNING id`,
      [householdId, acct, today, amountMinor, payee],
    )
  ).rows[0]?.id as string;
const row = async (id: string) =>
  (
    await app.pool.query<{ category_id: string | null; categorized_by: string; locked_attrs: string[] }>(
      "SELECT category_id, categorized_by, locked_attrs FROM transactions WHERE id = $1",
      [id],
    )
  ).rows[0];

describe("a correction teaches the app, across banks", () => {
  it("the next line for the same payee, in another bank's wording, gets the chosen category", async () => {
    const mine = await category("Loop: eating out");
    const first = await tx("UPI-SWIGGY-swiggy@ybl-123456789012-PAYMENT", "-30000");
    expect((await c.req("PATCH", `/api/transactions/${first}`, { categoryId: mine })).statusCode).toBe(200);

    const [got] = await categoriseRows(
      app.pool,
      householdId,
      userId,
      [{ narration: "POS 437551XXXXXX1234 SWIGGY BANGALORE IN", amountMinor: -45000n }],
      { hintSecret: secret() },
    );
    expect(got?.categoryId).toBe(mine);
    expect(got?.provenance).toBe("learned");
  }, 60_000);

  it("never learns from a transfer-type category or from a line that names nobody", async () => {
    const transfer = await category("Loop: moving money", "transfer");
    const a = await tx("UPI-HDFCBANK-hdfc@okhdfc-998877665544-SELF", "-100000");
    await c.req("PATCH", `/api/transactions/${a}`, { categoryId: transfer });
    const [t] = await categoriseRows(
      app.pool,
      householdId,
      userId,
      [{ narration: "UPI-HDFCBANK-hdfc@okhdfc-112233445566-SELF", amountMinor: -100000n }],
      { hintSecret: secret() },
    );
    expect(t?.categoryId).not.toBe(transfer);

    const mine = await category("Loop: nameless");
    const b = await tx("Payment from Ph", "50000");
    await c.req("PATCH", `/api/transactions/${b}`, { categoryId: mine });
    const hints = await app.pool.query("SELECT 1 FROM user_category_hints WHERE category_id = $1", [mine]);
    expect(hints.rowCount).toBe(0);
  }, 60_000);
});

describe("editing a note does not lock what the app chose", () => {
  it("only fields that change are written and locked; confirming makes a suggestion the person's own", async () => {
    const cat = await category("Loop: groceries");
    const id = await tx("DMART SOMEWHERE", "-120000");
    await app.pool.query(
      "UPDATE transactions SET category_id = $1, categorized_by = 'dictionary', locked_attrs = '{}' WHERE id = $2",
      [cat, id],
    );
    // the edit form sends everything it shows; only the note differs
    const r = await c.req("PATCH", `/api/transactions/${id}`, {
      postedOn: today,
      amountMinor: "-120000",
      payee: "DMART SOMEWHERE",
      categoryId: cat,
      notes: "weekly shop",
    });
    expect(r.statusCode).toBe(200);
    expect(c.json<{ categoryChanged: boolean }>(r).categoryChanged).toBe(false);
    const after = await row(id);
    expect(after?.categorized_by).toBe("dictionary");
    expect(after?.locked_attrs ?? []).not.toContain("category");
    expect(after?.locked_attrs ?? []).not.toContain("payee");

    expect((await c.req("POST", `/api/transactions/${id}/confirm-category`, {})).statusCode).toBe(200);
    const confirmed = await row(id);
    expect(confirmed?.categorized_by).toBe("user");
    expect(confirmed?.locked_attrs).toContain("category");
  }, 60_000);

  it("a real category change is locked and recorded as the person's", async () => {
    const one = await category("Loop: one");
    const two = await category("Loop: two");
    const id = await tx("SOME SHOP", "-1000", { categoryId: one });
    await c.req("PATCH", `/api/transactions/${id}`, { categoryId: two });
    const after = await row(id);
    expect(after).toMatchObject({ category_id: two, categorized_by: "user" });
    expect(after?.locked_attrs).toContain("category");
  }, 60_000);
});

describe("also change the others, with a preview and an undo", () => {
  // these tests are about the preview and the undo; the automatic carry has its own tests (category-carry.test.ts)
  beforeAll(async () => {
    await c.req("PATCH", "/api/settings", { set: { carryCategoryToSamePayee: false } });
  });

  it("lists the same payee's other transactions, skips locked and other-direction rows, applies, and undoes", async () => {
    const food = await category("Loop: takeaway");
    const other = await category("Loop: other");
    const a = await blank("UPI-ZOMATO-zomato@axis-111111111111-PAYMENT", "-20000");
    const b = await blank("ZOMATO ORDER 123 MUMBAI", "-35000");
    const d = await blank("UPI/DR/222222222222/ZOMATO/UTIB/zomato@axis", "-41000");
    const locked = await tx("POS 437551XXXXXX1234 ZOMATO LTD", "-52000", { categoryId: other });
    const credit = await blank("ZOMATO REFUND CREDIT", "15000");

    await c.req("PATCH", `/api/transactions/${a}`, { categoryId: food });
    const preview = c.json<{ merchantKey: string; count: number; ids: string[]; totalMinor: string }>(
      await c.req("POST", "/api/transactions/similar", { transactionId: a, categoryId: food }),
    );
    expect(preview.merchantKey).toBe("zomato");
    expect(preview.ids).toEqual(expect.arrayContaining([b, d]));
    expect(preview.ids).not.toContain(locked); // the person's own earlier choice
    expect(preview.ids).not.toContain(credit); // money in does not fit an expense category
    expect(preview.ids).not.toContain(a);

    const applied = c.json<{ batchId: string; changed: number }>(
      await c.req("POST", "/api/transactions/similar/apply", { ids: [b, d], categoryId: food }),
    );
    expect(applied.changed).toBe(2);
    expect((await row(b))?.category_id).toBe(food);
    expect((await row(d))?.categorized_by).toBe("user");
    expect((await row(locked))?.category_id).toBe(other);

    const undone = c.json<{ restored: number }>(
      await c.req("POST", "/api/transactions/similar/undo", { batchId: applied.batchId }),
    );
    expect(undone.restored).toBe(2);
    expect((await row(b))?.category_id).toBeNull();
    expect((await row(b))?.locked_attrs ?? []).not.toContain("category");
    // undoing twice is refused
    expect(
      (await c.req("POST", "/api/transactions/similar/undo", { batchId: applied.batchId })).statusCode,
    ).toBe(404);
  }, 90_000);

  it("an undo leaves alone what was changed again since", async () => {
    const food = await category("Loop: lunch");
    const later = await category("Loop: later");
    const a = await blank("BIGBASKET ORDER 1", "-10000");
    const b = await blank("BIGBASKET ORDER 2", "-12000");
    await c.req("PATCH", `/api/transactions/${a}`, { categoryId: food });
    const applied = c.json<{ batchId: string }>(
      await c.req("POST", "/api/transactions/similar/apply", { ids: [b], categoryId: food }),
    );
    await c.req("PATCH", `/api/transactions/${b}`, { categoryId: later });
    const undone = c.json<{ restored: number }>(
      await c.req("POST", "/api/transactions/similar/undo", { batchId: applied.batchId }),
    );
    expect(undone.restored).toBe(0);
    expect((await row(b))?.category_id).toBe(later);
  }, 60_000);
});

describe("the needs-a-category list", () => {
  it("groups by payee, ranks by rupees, suggests from the built-in list, and a snoozed group goes away", async () => {
    await app.pool.query("DELETE FROM transactions WHERE household_id = $1", [householdId]);
    await blank("UPI-SWIGGY-swiggy@ybl-123456789012-PAYMENT", "-30000");
    await blank("SWIGGY INSTAMART 55", "-45000");
    await blank("UPI/DR/412345678901/ZOMATO/YESB/zomato@axis", "-500000");
    await blank("RANDOM LOCAL STORE", "-1000");

    const first = c.json<{
      groups: {
        merchantKey: string;
        count: number;
        totalMinor: string;
        suggestion: { categoryName: string } | null;
      }[];
    }>(await c.req("GET", "/api/transactions/needs-category"));
    expect(first.groups[0]?.merchantKey).toBe("zomato");
    expect(first.groups[0]?.totalMinor).toBe("500000");
    const swiggy = first.groups.find((g) => g.merchantKey === "swiggy");
    expect(swiggy?.count).toBeGreaterThanOrEqual(1);
    expect(first.groups.find((g) => g.merchantKey === "zomato")?.suggestion).not.toBeNull();

    await c.req("POST", "/api/transactions/needs-category/snooze", { merchantKey: "zomato", days: 7 });
    const second = c.json<{ groups: { merchantKey: string }[]; snoozed: number }>(
      await c.req("GET", "/api/transactions/needs-category"),
    );
    expect(second.groups.map((g) => g.merchantKey)).not.toContain("zomato");
    expect(second.snoozed).toBe(1);
  }, 60_000);
});

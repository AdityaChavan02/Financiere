import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";
const today = new Date().toLocaleDateString("en-CA");

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  const r = await c.req("POST", "/api/auth/register", {
    householdName: "Carry",
    name: "Owner",
    email: "carry@example.com",
    password: "a long carry password",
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
});
afterAll(async () => close());

const category = async (name: string, kind = "expense") =>
  c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind, parentId: null })).id;
const tx = async (payee: string, amountMinor: string, extra: Record<string, unknown> = {}) =>
  c.json<{ transaction: { id: string } }>(
    await c.req("POST", "/api/transactions", { accountId: acct, postedOn: today, amountMinor, payee, ...extra }),
  ).transaction.id;
const row = async (id: string) =>
  (
    await app.pool.query<{ category_id: string | null; categorized_by: string }>(
      "SELECT category_id, categorized_by FROM transactions WHERE id = $1",
      [id],
    )
  ).rows[0] as { category_id: string | null; categorized_by: string };

// the four lines of one person, as one bank wrote them: three over UPI and one through a card machine
const UPI_1 = "UPI-SETH TARACHAND RAMNA-**********************1365@INDIANBK-IDIBOOON012-827056548";
const UPI_2 = "UPI-SETH TARACHAND RAMNA-**********************1365@INDIANBK-IDIB000N012-946235100";
const SWIPE = "UPI-SETH TARACHAND RAMNA-MSWIPE.1400011226001365@INDIANBK-IDIB000N012-3245678";
const PLAIN = "SETH TARACHAND RAMNA";

describe("choosing a category for one payment puts the rest of that payee there too", () => {
  it("carries to every line of the same payee, however the bank wrote it, and says so with a way back", async () => {
    const health = await category("Health care");
    const a = await tx(UPI_1, "-250000");
    const b = await tx(UPI_2, "-250000");
    const s = await tx(SWIPE, "-250000");
    const p = await tx(PLAIN, "-100000");
    const other = await tx("Somebody Else", "-90000");
    for (const id of [a, b, s, p, other]) expect((await row(id)).category_id).toBeNull();

    const r = await c.req("PATCH", `/api/transactions/${a}`, { categoryId: health });
    expect(r.statusCode).toBe(200);
    const body = c.json<{ categoryChanged: boolean; alsoChanged: number; batchId: string | null; label: string }>(r);
    expect(body.categoryChanged).toBe(true);
    expect(body.alsoChanged).toBe(3);
    expect(body.batchId).toBeTruthy();
    expect(body.label).toBe("Seth Tarachand Ramna");

    expect(await row(a)).toMatchObject({ category_id: health, categorized_by: "user" });
    // the others follow, marked as learned from the choice (not as the person's own, so a later change moves them again)
    for (const id of [b, s, p]) expect(await row(id)).toMatchObject({ category_id: health, categorized_by: "learned" });
    // a different payee is left alone
    expect((await row(other)).category_id).toBeNull();

    // the way back
    const undo = await c.req("POST", "/api/transactions/similar/undo", { batchId: body.batchId });
    expect(undo.statusCode).toBe(200);
    for (const id of [b, s, p]) expect((await row(id)).category_id).toBeNull();
    expect((await row(a)).category_id).toBe(health);
  });

  it("never touches a payment the person chose themselves, and moves the learned ones when they change their mind", async () => {
    const rent = await category("Rent paid");
    const fun = await category("Fun and games");
    const mine = await tx("UPI-ARUN KUMAR TRADERS-1234@OKAXIS-SBIN0000001-111", "-50000");
    const second = await tx("UPI-ARUN KUMAR TRADERS-1234@OKAXIS-SBIN0000001-222", "-50000");
    const third = await tx("ARUN KUMAR TRADERS", "-50000");
    expect((await c.req("PATCH", `/api/transactions/${mine}`, { categoryId: fun })).statusCode).toBe(200);
    expect((await row(second)).categorized_by).toBe("learned");
    const r = c.json<{ alsoChanged: number }>(await c.req("PATCH", `/api/transactions/${third}`, { categoryId: rent }));
    // the learned one moves with the new choice; the one the person chose stays
    expect(r.alsoChanged).toBe(1);
    expect((await row(mine)).category_id).toBe(fun);
    expect((await row(second)).category_id).toBe(rent);
    expect((await row(third)).category_id).toBe(rent);
  });

  it("does not put money in under an expense category, and bulk choices carry too", async () => {
    const food = await category("Food run");
    const out1 = await tx("UPI-CHAI POINT NAGAR-9988@YBL-HDFC0000001-1", "-12000");
    const out2 = await tx("UPI-CHAI POINT NAGAR-9988@YBL-HDFC0000001-2", "-13000");
    const back = await tx("UPI-CHAI POINT NAGAR-9988@YBL-HDFC0000001-3", "5000"); // a refund-like credit
    const r = await c.req("POST", "/api/transactions/bulk-categorize", { ids: [out1], categoryId: food });
    expect(r.statusCode).toBe(200);
    expect(c.json<{ alsoChanged: number }>(r).alsoChanged).toBe(1);
    expect((await row(out2)).category_id).toBe(food);
    expect((await row(back)).category_id).toBeNull();
  });

  it("can be switched off in the household's rules", async () => {
    const parking = await category("Parking fees");
    const x1 = await tx("UPI-QZXV MEHTA SONS-5555@YBL-HDFC0000001-1", "-4000");
    const x2 = await tx("UPI-QZXV MEHTA SONS-5555@YBL-HDFC0000001-2", "-4000");
    const off = await c.req("PATCH", "/api/settings", { set: { carryCategoryToSamePayee: false } });
    expect(off.statusCode).toBe(200);
    const r = c.json<{ alsoChanged: number }>(await c.req("PATCH", `/api/transactions/${x1}`, { categoryId: parking }));
    expect(r.alsoChanged).toBe(0);
    expect((await row(x2)).category_id).toBeNull();
    await c.req("PATCH", "/api/settings", { set: { carryCategoryToSamePayee: true } });
  });
});

describe("a payment added by hand, by Warren or by voice is categorised on the way in", () => {
  it("uses what was chosen before for that payee, and the dictionary", async () => {
    const groceries = await category("Weekly shop");
    const first = await tx("UPI-GREEN GROCER LTD-7777@YBL-HDFC0000001-1", "-30000", { categoryId: groceries });
    expect((await row(first)).categorized_by).toBe("user");
    // no category given: the household has put this payee under Weekly shop before
    const next = await tx("UPI-GREEN GROCER LTD-7777@YBL-HDFC0000001-2", "-31000");
    expect(await row(next)).toMatchObject({ category_id: groceries, categorized_by: "learned" });
    // a brand the built-in dictionary knows
    const swiggy = await tx("Swiggy order", "-45000");
    const got = await row(swiggy);
    expect(got.category_id).not.toBeNull();
    expect(got.categorized_by).toBe("dictionary");
    // nothing is known about this one: it stays blank rather than guessing
    const unknown = await tx("Qzxv Wplk Trading", "-1000");
    expect((await row(unknown)).category_id).toBeNull();
  });

  it("looks again when the payee or the memo is edited, but never over a category the person chose", async () => {
    const t = await tx("Qzxv Wplk Trading two", "-2000");
    expect((await row(t)).category_id).toBeNull();
    await c.req("PATCH", `/api/transactions/${t}`, { payee: "Swiggy" });
    expect((await row(t)).categorized_by).toBe("dictionary");
    const mine = await category("My own pick");
    const u = await tx("Swiggy dinner", "-2000", { categoryId: mine });
    await c.req("PATCH", `/api/transactions/${u}`, { payee: "Zomato" });
    expect((await row(u)).category_id).toBe(mine);
  });

  it("'Categorise the rest' fills what is still blank from everything the app knows, and leaves the rest", async () => {
    const taxi = await category("Cab rides");
    const seen = await tx("UPI-RIDE HAILER-4321@YBL-HDFC0000001-1", "-9000", { categoryId: taxi });
    expect((await row(seen)).category_id).toBe(taxi);
    // two blank ones inserted behind the app's back (as an old import might have left them)
    const ids: string[] = [];
    for (const n of ["2", "3"]) {
      const r = await app.pool.query<{ id: string }>(
        `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, categorized_by)
         SELECT household_id, id, CURRENT_DATE, -9000, $1, '', '' FROM accounts WHERE id = $2 RETURNING id`,
        [`UPI-RIDE HAILER-4321@YBL-HDFC0000001-${n}`, acct],
      );
      ids.push(r.rows[0]?.id as string);
    }
    const r = await c.req("POST", "/api/transactions/auto-categorise", {});
    expect(r.statusCode).toBe(200);
    expect(c.json<{ categorised: number }>(r).categorised).toBeGreaterThanOrEqual(2);
    for (const id of ids) expect((await row(id)).category_id).toBe(taxi);
  });
});

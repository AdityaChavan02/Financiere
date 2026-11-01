import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp, multipart } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let account = "";
let groceries = "";
let household = "";
let gifts = "";

const today = new Date().toLocaleDateString("en-CA");
const month = today.slice(0, 7);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);

async function tx(body: Record<string, unknown>) {
  const res = await c.req("POST", "/api/transactions", { accountId: account, postedOn: today, ...body });
  expect(res.statusCode).toBe(201);
  return c.json<{ transaction: { id: string } }>(res).transaction.id;
}
async function dashboard() {
  return c.json<{
    spendingByCategory: { categoryId: string | null; totalMinor: string }[];
    cashflow: { month: string; expenseMinor: string; incomeMinor: string }[];
    accounts: { id: string; balanceMinor: string }[];
  }>(await c.req("GET", "/api/reports/dashboard"));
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
  account = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Bank",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2026-01-01",
    }),
  ).account.id;
  // a new household already has a starter set of categories; use them, creating only what is missing
  const existing = c.json<{ categories: { id: string; name: string }[] }>(
    await c.req("GET", "/api/categories"),
  ).categories;
  const cat = async (name: string) =>
    existing.find((e) => e.name === name)?.id ??
    c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind: "expense" })).id;
  groceries = await cat("Groceries");
  household = await cat("Household");
  gifts = await cat("Gifts");
});
afterAll(async () => close());

describe("tags", () => {
  it("are unique ignoring case, attach to transactions, filter, and can be replaced on delete", async () => {
    const a = c.json<{ id: string }>(await c.req("POST", "/api/tags", { name: "Travel" })).id;
    const dup = await c.req("POST", "/api/tags", { name: "travel" });
    expect(dup.statusCode).toBe(409);
    const b = c.json<{ id: string }>(
      await c.req("POST", "/api/tags", { name: "Trips", color: "#4da568" }),
    ).id;

    const t1 = await tx({ amountMinor: "-1000", payee: "Cab", tagIds: [a] });
    await tx({ amountMinor: "-2000", payee: "Hotel", tagIds: [a, b] });
    await tx({ amountMinor: "-300", payee: "Tea" });

    const byTag = c.json<{ transactions: unknown[] }>(await c.req("GET", `/api/transactions?tagId=${a}`));
    expect(byTag.transactions).toHaveLength(2);
    const untagged = c.json<{ transactions: unknown[] }>(await c.req("GET", "/api/transactions?tagId=none"));
    expect(untagged.transactions.length).toBeGreaterThanOrEqual(1);

    // someone else's tag id is refused
    const bad = await c.req("PATCH", `/api/transactions/${t1}`, {
      tagIds: ["11111111-1111-4111-8111-111111111111"],
    });
    expect(bad.statusCode).toBe(400);

    const del = await c.req("DELETE", `/api/tags/${a}?moveTo=${b}`);
    expect(del.statusCode).toBe(200);
    const after = c.json<{ transactions: unknown[] }>(await c.req("GET", `/api/transactions?tagId=${b}`));
    expect(after.transactions).toHaveLength(2); // Cab moved over; Hotel already had it and is not doubled
  });
});

describe("merchants", () => {
  it("are created from repeated payees and linked, without touching hand-linked rows", async () => {
    await tx({ amountMinor: "-500", payee: "Swiggy" });
    await tx({ amountMinor: "-600", payee: "swiggy" });
    const res = c.json<{ created: number; linked: number }>(
      await c.req("POST", "/api/merchants/from-payees", {}),
    );
    expect(res.created).toBe(1);
    expect(res.linked).toBe(2);
    const again = c.json<{ created: number; linked: number }>(
      await c.req("POST", "/api/merchants/from-payees", {}),
    );
    expect(again).toEqual({ created: 0, linked: 0 });
    const list = c.json<{ merchants: { name: string; usedCount: number }[] }>(
      await c.req("GET", "/api/merchants"),
    );
    expect(list.merchants.find((m) => m.name.toLowerCase() === "swiggy")?.usedCount).toBe(2);
  });
});

describe("leaving things out of the numbers", () => {
  it("excluded and one-time transactions do not count in spending, but still move the balance", async () => {
    const before = await dashboard();
    const spent0 = BigInt(before.cashflow.find((m) => m.month === month)?.expenseMinor ?? "0");
    const bal0 = BigInt(before.accounts.find((a) => a.id === account)?.balanceMinor ?? "0");

    const normal = await tx({ amountMinor: "-10000", payee: "Normal" });
    const once = await tx({ amountMinor: "-50000", payee: "Laptop", kind: "one_time" });
    const hidden = await tx({ amountMinor: "-70000", payee: "Test entry" });
    await c.req("PATCH", `/api/transactions/${hidden}`, { excluded: true });

    const after = await dashboard();
    const spent1 = BigInt(after.cashflow.find((m) => m.month === month)?.expenseMinor ?? "0");
    const bal1 = BigInt(after.accounts.find((a) => a.id === account)?.balanceMinor ?? "0");
    expect(spent1 - spent0).toBe(10000n);
    expect(bal0 - bal1).toBe(130000n);
    expect([normal, once, hidden]).toHaveLength(3);
  });
});

describe("splits", () => {
  it("divide one payment across categories; reports follow the parts; the balance is untouched", async () => {
    const before = await dashboard();
    const bal0 = BigInt(before.accounts.find((a) => a.id === account)?.balanceMinor ?? "0");
    const id = await tx({ amountMinor: "-90000", payee: "Qzv Traders" });
    const afterAdd = await dashboard();
    const groceryBefore = BigInt(
      afterAdd.spendingByCategory.find((s) => s.categoryId === groceries)?.totalMinor ?? "0",
    );

    const mismatch = await c.req("PUT", `/api/transactions/${id}/splits`, {
      parts: [
        { amountMinor: "-50000", categoryId: groceries },
        { amountMinor: "-30000", categoryId: household },
      ],
    });
    expect(mismatch.statusCode).toBe(400);

    const ok = await c.req("PUT", `/api/transactions/${id}/splits`, {
      parts: [
        { amountMinor: "-50000", categoryId: groceries },
        { amountMinor: "-30000", categoryId: household },
        { amountMinor: "-10000", categoryId: gifts },
      ],
    });
    expect(ok.statusCode).toBe(200);

    const after = await dashboard();
    const bal1 = BigInt(after.accounts.find((a) => a.id === account)?.balanceMinor ?? "0");
    expect(bal0 - bal1).toBe(90000n); // money moved once, not twice
    const g = BigInt(after.spendingByCategory.find((s) => s.categoryId === groceries)?.totalMinor ?? "0");
    expect(g - groceryBefore).toBe(50000n);
    const h = BigInt(after.spendingByCategory.find((s) => s.categoryId === household)?.totalMinor ?? "0");
    expect(h).toBe(30000n);

    // changing the amount of a split transaction would orphan the parts: the database refuses
    const edit = await c.req("PATCH", `/api/transactions/${id}`, { amountMinor: "-95000" });
    expect(edit.statusCode).toBeGreaterThanOrEqual(400);

    expect((await c.req("DELETE", `/api/transactions/${id}/splits`)).statusCode).toBe(200);
    const restored = await dashboard();
    expect(BigInt(restored.accounts.find((a) => a.id === account)?.balanceMinor ?? "0")).toBe(bal1);
  });
});

describe("attachments", () => {
  it("accepts images/PDFs by their bytes, encrypts them, caps at 10, and downloads intact", async () => {
    const id = await tx({ amountMinor: "-100", payee: "Receipt" });
    const exe = multipart("virus.png", Buffer.from("MZ not an image at all"), "image/png");
    const rejected = await app.inject({
      method: "POST",
      url: `/api/transactions/${id}/attachments`,
      headers: { ...exe.headers, cookie: c.cookie },
      payload: exe.body,
    });
    expect(rejected.statusCode).toBe(400);

    const up = multipart("bill.png", PNG, "image/png");
    const created = await app.inject({
      method: "POST",
      url: `/api/transactions/${id}/attachments`,
      headers: { ...up.headers, cookie: c.cookie },
      payload: up.body,
    });
    expect(created.statusCode).toBe(201);
    const attId = JSON.parse(created.body).id as string;

    const key = (
      await app.pool.query<{ storage_key: string }>(
        "SELECT storage_key FROM transaction_attachments WHERE id=$1",
        [attId],
      )
    ).rows[0]?.storage_key as string;
    const onDisk = await app.blobs.get(key);
    expect(onDisk.includes(PNG.subarray(0, 8))).toBe(false); // ciphertext, not the image

    const dl = await c.req("GET", `/api/transactions/${id}/attachments/${attId}`);
    expect(dl.statusCode).toBe(200);
    expect(Buffer.compare(dl.rawPayload, PNG)).toBe(0);

    for (let i = 0; i < 9; i++) {
      const m = multipart(`b${i}.png`, PNG, "image/png");
      const r = await app.inject({
        method: "POST",
        url: `/api/transactions/${id}/attachments`,
        headers: { ...m.headers, cookie: c.cookie },
        payload: m.body,
      });
      expect(r.statusCode).toBe(201);
    }
    const m = multipart("one-too-many.png", PNG, "image/png");
    const over = await app.inject({
      method: "POST",
      url: `/api/transactions/${id}/attachments`,
      headers: { ...m.headers, cookie: c.cookie },
      payload: m.body,
    });
    expect(over.statusCode).toBe(400);
  });
});

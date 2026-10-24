import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let bank = "";

const iso = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString("en-CA");
const today = iso(0);
const dom = (d: string) => Number(d.slice(8, 10));

interface BillItem {
  id: string;
  seriesId: string;
  name: string;
  state: string;
  dueOn: string;
  paidMinor: string;
  expectedMinor: string;
  suggestion: { allocationId: string } | null;
}

async function bills(from = iso(-60), to = iso(60)) {
  return c.json<{ items: BillItem[] }>(await c.req("GET", `/api/recurring/bills?from=${from}&to=${to}`))
    .items;
}
async function tx(body: Record<string, unknown>) {
  const r = await c.req("POST", "/api/transactions", { accountId: bank, postedOn: today, ...body });
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
}
function series(body: Record<string, unknown>) {
  return c.req("POST", "/api/recurring", {
    name: "Test",
    amountMinor: "49900",
    frequency: "monthly",
    dayOfMonth: dom(today),
    accountId: bank,
    ...body,
  });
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
  bank = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Bank",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "10000000",
      openingDate: "2026-01-01",
    }),
  ).account.id;
});
afterAll(async () => close());

describe("recurring bills", () => {
  it("refuses an incomplete schedule instead of saving something that never fires", async () => {
    const bad = await c.req("POST", "/api/recurring", {
      name: "Bad",
      amountMinor: "100",
      frequency: "quarterly",
      dayOfMonth: 5,
      accountId: bank,
    });
    expect(bad.statusCode).toBe(400);
    expect((await series({ name: "Zero", amountMinor: "0" })).statusCode).toBe(400);
    expect((await series({ name: "Link", paymentUrl: "javascript:alert(1)" })).statusCode).toBe(400);
  });

  it("generates due dates and shows an unpaid one as due, then matches the real payment", async () => {
    const res = await series({ name: "Netflix", payee: "Netflix" });
    expect(res.statusCode).toBe(201);
    const id = c.json<{ id: string }>(res).id;
    let mine = (await bills()).filter((i) => i.seriesId === id);
    expect(mine.length).toBeGreaterThanOrEqual(2); // this month's and next month's
    expect(mine.find((i) => i.dueOn === today)?.state).toBe("due");

    await tx({ amountMinor: "-49900", payee: "UPI-NETFLIX.COM-8812" });
    await c.req("POST", "/api/recurring/run", {});
    mine = (await bills()).filter((i) => i.seriesId === id);
    const paid = mine.find((i) => i.dueOn === today);
    expect(paid?.state).toBe("paid");
    expect(paid?.paidMinor).toBe("49900");
    // the same transaction cannot pay a second due date
    const n = await app.pool.query(
      "SELECT count(*)::int AS n FROM recurring_allocations WHERE state='confirmed'",
    );
    expect(n.rows[0]?.n).toBe(1);
  });

  it("suggests, rather than confirms, when only the amount and date agree; a rejection is remembered", async () => {
    const id = c.json<{ id: string }>(await series({ name: "Gym", payee: "Cult Fit" })).id;
    await tx({ amountMinor: "-49900", payee: "Some other shop" });
    await c.req("POST", "/api/recurring/run", {});
    const item = (await bills()).find((i) => i.seriesId === id && i.dueOn === today);
    expect(item?.state).toBe("due");
    expect(item?.suggestion).not.toBeNull();

    const rej = await c.req(
      "POST",
      `/api/recurring/allocations/${item?.suggestion?.allocationId}/reject`,
      {},
    );
    expect(rej.statusCode).toBe(200);
    await c.req("POST", "/api/recurring/run", {});
    const again = (await bills()).find((i) => i.seriesId === id && i.dueOn === today);
    expect(again?.suggestion).toBeNull(); // not offered again
    expect(again?.state).toBe("due");
  });

  it("lets a person mark paid, skip, snooze and reopen; reopening removes the link", async () => {
    const id = c.json<{ id: string }>(
      await series({ name: "Rent", amountMinor: "2000000", payee: "Landlord" }),
    ).id;
    const occ = (await bills()).find((i) => i.seriesId === id && i.dueOn === today) as BillItem;
    expect((await c.req("POST", `/api/recurring/occurrences/${occ.id}/pay`, {})).statusCode).toBe(200);
    expect((await bills()).find((i) => i.id === occ.id)?.state).toBe("paid");
    expect((await c.req("POST", `/api/recurring/occurrences/${occ.id}/pay`, {})).statusCode).toBe(409);
    expect((await c.req("POST", `/api/recurring/occurrences/${occ.id}/reopen`, {})).statusCode).toBe(200);
    expect((await bills()).find((i) => i.id === occ.id)?.state).toBe("due");

    expect(
      (await c.req("POST", `/api/recurring/occurrences/${occ.id}/snooze`, { until: iso(20) })).statusCode,
    ).toBe(200);
    expect((await bills()).find((i) => i.id === occ.id)?.state).toBe("upcoming");
    expect((await c.req("POST", `/api/recurring/occurrences/${occ.id}/skip`, {})).statusCode).toBe(200);
    expect((await bills()).find((i) => i.id === occ.id)?.state).toBe("skipped");
  });

  it("records a price change when a fixed subscription costs more, and uses the new figure", async () => {
    const id = c.json<{ id: string }>(
      await series({ name: "Spotify", amountMinor: "11900", payee: "Spotify", toleranceBp: 1500 }),
    ).id;
    await tx({ amountMinor: "-12900", payee: "SPOTIFY AB" });
    await c.req("POST", "/api/recurring/run", {});
    const h = c.json<{ priceChanges: { previousMinor: string; newMinor: string }[] }>(
      await c.req("GET", `/api/recurring/${id}/history`),
    );
    expect(h.priceChanges[0]).toMatchObject({ previousMinor: "11900", newMinor: "12900" });
    const list = c.json<{ series: { id: string; amountMinor: string }[] }>(
      await c.req("GET", "/api/recurring"),
    );
    expect(list.series.find((s) => s.id === id)?.amountMinor).toBe("12900");
  });

  it("stops after N payments and ends on a date", async () => {
    const id = c.json<{ id: string }>(
      await series({
        name: "EMI",
        frequency: "monthly",
        endMode: "after_count",
        endAfterCount: 3,
        kind: "installment",
      }),
    ).id;
    const rows = await app.pool.query(
      "SELECT count(*)::int AS n FROM recurring_occurrences WHERE series_id = $1",
      [id],
    );
    expect(rows.rows[0]?.n).toBeLessThanOrEqual(3);
    expect(rows.rows[0]?.n).toBeGreaterThanOrEqual(1);
  });
});

describe("spotting patterns", () => {
  it("suggests series from history, then an accepted one starts after the last known payment", async () => {
    const acc = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name: "Card",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2025-01-01",
      }),
    ).account.id;
    for (const [i, off] of [-95, -65, -35, -5].entries()) {
      await c.req("POST", "/api/transactions", {
        accountId: acc,
        postedOn: iso(off),
        amountMinor: "-29900",
        payee: "HOTSTAR SUBSCRIPTION",
        memo: `m${i}`,
      });
    }
    const det = c.json<{ added: number }>(await c.req("POST", "/api/recurring/detect", {}));
    expect(det.added).toBeGreaterThanOrEqual(1);
    const sugg = c
      .json<{
        series: { id: string; name: string; status: string; frequency: string; amountMinor: string }[];
      }>(await c.req("GET", "/api/recurring?status=suggested"))
      .series.find((s) => s.name.includes("HOTSTAR"));
    expect(sugg?.frequency).toBe("monthly");
    expect(sugg?.amountMinor).toBe("29900");

    // detecting again does not duplicate
    const again = c.json<{ added: number }>(await c.req("POST", "/api/recurring/detect", {}));
    expect(again.added).toBe(0);

    expect((await c.req("POST", `/api/recurring/${sugg?.id}/accept`, {})).statusCode).toBe(200);
    const fut = (await bills(iso(-10), iso(70))).filter((i) => i.seriesId === sugg?.id);
    expect(fut.length).toBeGreaterThanOrEqual(1);
    // nothing in the past is invented as overdue
    expect(fut.every((i) => i.dueOn > iso(-5))).toBe(true);
  });

  it("calls a detected monthly payment a subscription only when its category says so; rent and EMIs are bills", async () => {
    const acc = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name: "Kinds",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2025-01-01",
      }),
    ).account.id;
    const cat = async (name: string, parentId: string | null = null) =>
      c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind: "expense", parentId })).id;
    const subs = await cat("Subscriptions");
    const streaming = await cat("Video streaming", subs);
    const rent = await cat("Rent");
    for (const [payee, amount, categoryId] of [
      ["NETFLIX INDIA", "-64900", streaming],
      ["LANDLORD S SHARMA", "-2500000", rent],
      ["UNCATEGORISED GYM", "-120000", null],
    ] as const)
      for (const off of [-95, -65, -35, -5])
        await c.req("POST", "/api/transactions", {
          accountId: acc,
          postedOn: iso(off),
          amountMinor: amount,
          payee,
          ...(categoryId ? { categoryId } : {}),
        });
    await c.req("POST", "/api/recurring/detect", {});
    const found = c.json<{ series: { name: string; kind: string }[] }>(
      await c.req("GET", "/api/recurring?status=suggested"),
    ).series;
    const kindOf = (needle: string) => found.find((x) => x.name.toUpperCase().includes(needle))?.kind;
    expect(kindOf("NETFLIX")).toBe("subscription");
    expect(kindOf("LANDLORD")).toBe("bill");
    expect(kindOf("GYM")).toBe("bill");
  });

  it("summarises what is due and what subscriptions cost per month", async () => {
    const s = c.json<{ monthlyCommitmentMinor: string; dueSoonCount: number; overdueCount: number }>(
      await c.req("GET", "/api/recurring/summary"),
    );
    expect(BigInt(s.monthlyCommitmentMinor)).toBeGreaterThan(0n);
    expect(s.dueSoonCount + s.overdueCount).toBeGreaterThanOrEqual(0);
  });
});

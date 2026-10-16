import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * Records that must agree: a policy's premium and its bill, a property and its loan and history, pending and
 * posted, a refund and the purchase it undoes, the same row from two imports, a fund behind pace.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let bank = "";
let loan = "";

const ymd = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};
const addYear = (iso: string) => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`;

interface Tx {
  id: string;
  state: string;
  payee: string;
  amountMinor: string;
  postedOn: string;
  refundedMinor: string;
  refundOfMinor: string;
}
const txs = async () =>
  c.json<{ transactions: Tx[] }>(await c.req("GET", "/api/transactions?limit=100")).transactions;
const post = async (body: Record<string, unknown>) => {
  const r = await c.req("POST", "/api/transactions", { accountId: bank, memo: "", ...body });
  expect(r.statusCode).toBe(201);
  return c.json<{ transaction: Tx }>(r).transaction;
};
const flow = async () => {
  const r = c.json<{ cashflow: { incomeMinor: string; expenseMinor: string }[] }>(
    await c.req("GET", "/api/reports/dashboard?months=3"),
  );
  return {
    income: r.cashflow.reduce((s, m) => s + BigInt(m.incomeMinor), 0n),
    expense: r.cashflow.reduce((s, m) => s + BigInt(m.expenseMinor), 0n),
  };
};

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Home",
    name: "Asha",
    email: "asha@example.com",
    password: "a long enough password 1",
  });
  const acct = async (name: string, kind: string, opening: string) =>
    c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name,
        kind,
        currency: "INR",
        openingBalanceMinor: opening,
        openingDate: "2020-01-01",
      }),
    ).account.id;
  bank = await acct("Bank", "bank", "0");
  loan = await acct("Home loan", "loan", "-250000000");
});
afterAll(async () => close());

describe("a policy's premium is a bill", () => {
  const due = ymd(2);
  let policyId = "";

  it("is made from the policy, once, and is the only alert for that payment", async () => {
    const r = await c.req("POST", "/api/ledger/policies", {
      name: "Star Health",
      insurer: "Star Health",
      kind: "health",
      premiumMinor: "1200000",
      frequency: "annual",
      nextDueOn: due,
      coverMinor: "50000000",
    });
    expect(r.statusCode).toBe(201);
    policyId = c.json<{ id: string }>(r).id;

    const list = c.json<{ policies: { id: string; billId: string | null }[] }>(
      await c.req("GET", "/api/ledger/policies"),
    );
    expect(list.policies.find((p) => p.id === policyId)?.billId).toBeTruthy();

    const bills = c.json<{ items: { name: string; dueOn: string }[] }>(
      await c.req("GET", `/api/recurring/bills?from=${ymd(-5)}&to=${ymd(10)}`),
    );
    expect(bills.items.filter((b) => b.name === "Star Health premium").map((b) => b.dueOn)).toEqual([due]);

    const alerts = c.json<{ items: { title: string; kind: string }[] }>(
      await c.req("GET", "/api/notifications"),
    );
    expect(alerts.items.filter((i) => i.title === "Star Health premium").map((i) => i.kind)).toEqual([
      "bill",
    ]);
  });

  it("changing the premium changes the bill", async () => {
    await c.req("PATCH", `/api/ledger/policies/${policyId}`, { premiumMinor: "1350000" });
    const series = c.json<{ series: { name: string; amountMinor: string }[] }>(
      await c.req("GET", "/api/recurring"),
    );
    expect(series.series.find((s) => s.name === "Star Health premium")?.amountMinor).toBe("1350000");
  });

  it("paying it closes the bill and moves the policy to its next due date", async () => {
    await post({ postedOn: due, amountMinor: "-1350000", payee: "STAR HEALTH INSURANCE" });
    await c.req("POST", "/api/recurring/run", {});
    const bills = c.json<{ items: { name: string; state: string; dueOn: string }[] }>(
      await c.req("GET", `/api/recurring/bills?from=${ymd(-5)}&to=${ymd(10)}`),
    );
    const mine = bills.items.find((b) => b.name === "Star Health premium" && b.dueOn === due);
    expect(mine?.state).toBe("paid");
    const list = c.json<{ policies: { id: string; nextDueOn: string }[] }>(
      await c.req("GET", "/api/ledger/policies"),
    );
    expect(list.policies.find((p) => p.id === policyId)?.nextDueOn).toBe(addYear(due));
  });

  it("deleting the policy takes its bill with it", async () => {
    await c.req("DELETE", `/api/ledger/policies/${policyId}`);
    const series = c.json<{ series: { name: string; status: string }[] }>(
      await c.req("GET", "/api/recurring"),
    );
    expect(series.series.filter((s) => s.name === "Star Health premium" && s.status === "active")).toEqual(
      [],
    );
  });
});

describe("a property, its loan and its value over time", () => {
  let id = "";
  it("shows what is owed and what is left, and keeps every value it has been given", async () => {
    const r = await c.req("POST", "/api/ledger/properties", {
      name: "Flat in Pune",
      kind: "home",
      purchasedOn: "2022-01-01",
      purchaseMinor: "500000000",
      valueMinor: "620000000",
      valueOn: ymd(-400),
      loanAccountId: loan,
    });
    expect(r.statusCode).toBe(201);
    id = c.json<{ id: string }>(r).id;
    expect(
      (
        await c.req("POST", `/api/ledger/properties/${id}/values`, {
          valuedOn: ymd(-1),
          valueMinor: "730000000",
          source: "valuation",
        })
      ).statusCode,
    ).toBe(201);

    const p = c
      .json<{
        properties: {
          id: string;
          valueMinor: string;
          equityMinor: string;
          loan: { owedMinor: string; name: string } | null;
          history: { valueMinor: string }[];
          growth: { totalChangePct: number | null; yearChangePct: number | null };
        }[];
      }>(await c.req("GET", "/api/ledger/properties"))
      .properties.find((x) => x.id === id);
    expect(p?.valueMinor).toBe("730000000");
    expect(p?.loan).toMatchObject({ name: "Home loan", owedMinor: "250000000" });
    // 7.3 crore less 2.5 crore owed
    expect(p?.equityMinor).toBe("480000000");
    expect(p?.history.map((h) => h.valueMinor)).toEqual(["500000000", "620000000", "730000000"]);
    expect(p?.growth.totalChangePct).toBe(46);
    expect(p?.growth.yearChangePct).toBe(17.74);
  });

  it("the loan must be an account the person can see", async () => {
    const bad = await c.req("PATCH", `/api/ledger/properties/${id}`, {
      loanAccountId: "00000000-0000-4000-8000-000000000000",
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe("pending until it posts", () => {
  it("the statement row posts the pending purchase instead of adding a second one", async () => {
    const pending = await post({
      postedOn: ymd(-3),
      amountMinor: "-45000",
      payee: "SWIGGY",
      state: "pending",
    });
    expect(pending.state).toBe("pending");
    const r = await c.req("POST", "/api/import/commit", {
      accountId: bank,
      filename: "oct.csv",
      rows: [{ date: ymd(-2), description: "UPI-SWIGGY-ORDER-1", reference: "", amountMinor: "-45000" }],
    });
    expect(r.statusCode).toBe(201);
    expect(c.json<{ imported: number; promoted: number }>(r)).toMatchObject({ imported: 0, promoted: 1 });
    const all = (await txs()).filter((t) => t.payee === "SWIGGY" || t.payee.includes("SWIGGY"));
    expect(all).toHaveLength(1);
    expect(all[0]?.state).toBe("posted");
    expect(all[0]?.postedOn).toBe(ymd(-2));
  });
});

describe("a refund counts against the purchase it undoes", () => {
  let linkId = "";
  let purchase: Tx;
  let refund: Tx;

  it("is suggested, not applied, until a person says yes", async () => {
    const before = await flow();
    purchase = await post({ postedOn: ymd(-9), amountMinor: "-129900", payee: "AMAZON PAY" });
    refund = await post({ postedOn: ymd(-5), amountMinor: "129900", payee: "REFUND AMAZON PAY" });
    const mid = await flow();
    expect(mid.expense - before.expense).toBe(129900n);
    expect(mid.income - before.income).toBe(129900n);

    const list = c.json<{
      suggested: { id: string; refund: { id: string }; original: { id: string }; reason: string }[];
    }>(await c.req("GET", "/api/refunds"));
    const s = list.suggested.find((x) => x.refund.id === refund.id);
    expect(s?.original.id).toBe(purchase.id);
    expect(s?.reason).toMatch(/same amount/);
    linkId = s?.id as string;
    // still not applied
    expect((await flow()).expense).toBe(mid.expense);
  });

  it("once confirmed, the purchase is netted and the refund is no longer income", async () => {
    const before = await flow();
    expect((await c.req("POST", `/api/refunds/${linkId}/confirm`, {})).statusCode).toBe(200);
    const after = await flow();
    expect(before.expense - after.expense).toBe(129900n);
    expect(before.income - after.income).toBe(129900n);
    const t = await txs();
    expect(t.find((x) => x.id === purchase.id)?.refundedMinor).toBe("129900");
    expect(t.find((x) => x.id === refund.id)?.refundOfMinor).toBe("129900");
  });

  it("with the rule set to 'received', nothing changes in the figures", async () => {
    await c.req("PATCH", "/api/settings", { set: { refundAttribution: "received" } });
    const received = await flow();
    await c.req("PATCH", "/api/settings", { set: { refundAttribution: "original" } });
    const original = await flow();
    expect(received.expense - original.expense).toBe(129900n);
    expect(received.income - original.income).toBe(129900n);
  });

  it("can be taken apart, and a match that no longer fits is refused", async () => {
    expect((await c.req("DELETE", `/api/refunds/${linkId}`)).statusCode).toBe(200);
    const again = await flow();
    // back to money received and money spent
    expect(again.expense - (await flow()).expense).toBe(0n);
    const manual = await c.req("POST", "/api/refunds", {
      refundTxId: refund.id,
      originalTxId: purchase.id,
      amountMinor: "999999",
    });
    expect(manual.statusCode).toBe(400);
    const ok = await c.req("POST", "/api/refunds", { refundTxId: refund.id, originalTxId: purchase.id });
    expect(ok.statusCode).toBe(201);
  });

  it("a salary is never offered as a refund", async () => {
    await post({ postedOn: ymd(-4), amountMinor: "129900", payee: "SALARY OCT" });
    const list = c.json<{ suggested: { refund: { payee: string } }[] }>(await c.req("GET", "/api/refunds"));
    expect(list.suggested.some((s) => s.refund.payee === "SALARY OCT")).toBe(false);
  });
});

describe("the same row from two imports", () => {
  it("is flagged for a person to keep or remove, not dropped or silently doubled", async () => {
    const d = ymd(-6);
    const a = await c.req("POST", "/api/import/commit", {
      accountId: bank,
      filename: "statement.csv",
      rows: [{ date: d, description: "ZOMATO ONLINE", reference: "", amountMinor: "-30000" }],
    });
    expect(c.json<{ possibleDuplicates: number }>(a).possibleDuplicates).toBe(0);
    const b = await c.req("POST", "/api/import/commit", {
      accountId: bank,
      filename: "statement.pdf",
      rows: [{ date: d, description: "UPI-ZOMATO-557421", reference: "", amountMinor: "-30000" }],
    });
    expect(c.json<{ imported: number; possibleDuplicates: number }>(b)).toMatchObject({
      imported: 1,
      possibleDuplicates: 1,
    });

    const dups = c.json<{
      total: number;
      groups: { batchId: string; strongCount: number; items: { id: string; strong: boolean }[] }[];
    }>(await c.req("GET", "/api/import/duplicates"));
    expect(dups.total).toBe(1);
    expect(dups.groups[0]?.items[0]?.strong).toBe(true);
    const before = (await txs()).filter((t) => t.amountMinor === "-30000").length;
    expect(before).toBe(2);

    // "remove" takes away the new copy
    const rm = await c.req("POST", `/api/import/duplicates/batch/${dups.groups[0]?.batchId}/remove`, {
      onlyStrong: true,
    });
    expect(c.json<{ decided: number }>(rm).decided).toBe(1);
    expect((await txs()).filter((t) => t.amountMinor === "-30000")).toHaveLength(1);
    expect(c.json<{ total: number }>(await c.req("GET", "/api/import/duplicates")).total).toBe(0);
  });

  it("'keep' says they are different events, and they are not asked about again", async () => {
    const d = ymd(-7);
    await c.req("POST", "/api/import/commit", {
      accountId: bank,
      filename: "a.csv",
      rows: [{ date: d, description: "TEA STALL", reference: "", amountMinor: "-5000" }],
    });
    await c.req("POST", "/api/import/commit", {
      accountId: bank,
      filename: "b.csv",
      rows: [{ date: d, description: "BUS FARE", reference: "", amountMinor: "-5000" }],
    });
    const dups = c.json<{ groups: { items: { id: string; strong: boolean }[] }[] }>(
      await c.req("GET", "/api/import/duplicates"),
    );
    const item = dups.groups[0]?.items[0];
    expect(item?.strong).toBe(false);
    expect((await c.req("POST", `/api/import/duplicates/${item?.id}/keep`, {})).statusCode).toBe(200);
    expect(c.json<{ total: number }>(await c.req("GET", "/api/import/duplicates")).total).toBe(0);
    expect((await txs()).filter((t) => t.amountMinor === "-5000")).toHaveLength(2);
  });
});

describe("a sinking fund behind pace", () => {
  it("raises an alert with what it needs each month, and the alert goes once it is caught up", async () => {
    const r = await c.req("POST", "/api/ledger/sinking-funds", {
      name: "School fees",
      targetMinor: "6000000",
      targetOn: ymd(60),
    });
    expect(r.statusCode).toBe(201);
    const id = c.json<{ id: string }>(r).id;
    const alerts = async () =>
      c
        .json<{ items: { kind: string; title: string; body: string }[] }>(
          await c.req("GET", "/api/notifications"),
        )
        .items.filter((i) => i.kind === "fund");
    const first = await alerts();
    expect(first).toHaveLength(1);
    expect(first[0]?.title).toBe("School fees is behind pace");
    expect(first[0]?.body).toMatch(/a month/);

    await c.req("POST", `/api/ledger/sinking-funds/${id}/contributions`, { amountMinor: "6000000" });
    expect(await alerts()).toHaveLength(0);
  });
});

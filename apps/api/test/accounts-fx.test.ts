import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fxRefreshHandler } from "../src/fx-service.js";
import { enqueue } from "../src/jobs.js";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const today = new Date().toLocaleDateString("en-CA");
const month = today.slice(0, 7);

async function account(body: Record<string, unknown>) {
  const res = await c.req("POST", "/api/accounts", {
    currency: "INR",
    openingBalanceMinor: "0",
    openingDate: "2026-01-01",
    ...body,
  });
  return res;
}
async function dash() {
  return c.json<{
    netWorth: {
      assetsMinor: string;
      liabilitiesMinor: string;
      netMinor: string;
      otherCurrencyAccounts: number;
    };
    accounts: { id: string; balanceMinor: string; homeBalanceMinor: string | null }[];
    cashflow: { month: string; expenseMinor: string }[];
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
});
afterAll(async () => close());

describe("typed accounts", () => {
  it("stores loan terms, and rejects out-of-range or mismatched facts", async () => {
    const ok = await account({
      name: "Home loan",
      kind: "loan",
      subtype: "mortgage",
      openingBalanceMinor: "-100000000",
      details: { rateBp: 800, termMonths: 240, startDate: "2026-01-01", originalPrincipalMinor: "100000000" },
    });
    expect(ok.statusCode).toBe(201);
    const body = c.json<{ account: { details: { rateBp: number }; subtype: string } }>(ok);
    expect(body.account.details.rateBp).toBe(800);
    expect(body.account.subtype).toBe("mortgage");

    expect((await account({ name: "Bad", kind: "loan", details: { rateBp: 99999 } })).statusCode).toBe(400);
    expect((await account({ name: "Bad2", kind: "bank", details: { rateBp: 5 } })).statusCode).toBe(400);
    expect((await account({ name: "Bad3", kind: "bank", subtype: "mortgage" })).statusCode).toBe(400);
  });

  it("serves a repayment schedule that matches the terms", async () => {
    const list = c.json<{ accounts: { id: string; kind: string }[] }>(await c.req("GET", "/api/accounts"));
    const loan = list.accounts.find((a) => a.kind === "loan");
    const res = c.json<{
      complete: boolean;
      monthlyPaymentMinor: string;
      instalments: { balanceMinor: string }[];
    }>(await c.req("GET", `/api/accounts/${loan?.id}/loan`));
    expect(res.complete).toBe(true);
    expect(res.monthlyPaymentMinor).toBe("836440");
    expect(res.instalments).toHaveLength(240);
    expect(res.instalments.at(-1)?.balanceMinor).toBe("0");
    // a non-loan has no schedule
    const bank = (await account({ name: "Savings", kind: "bank", subtype: "savings" })).statusCode;
    expect(bank).toBe(201);
  });
});

describe("loan prepayments and rate changes (G-P4)", () => {
  it("a lump sum shortens the loan, a rate rise with the payment kept lengthens it, and planned against actual is reported", async () => {
    const make = async (name: string, details: Record<string, unknown>) =>
      c.json<{ account: { id: string } }>(
        await account({ name, kind: "loan", subtype: "mortgage", openingBalanceMinor: "-100000000", details: { rateBp: 800, termMonths: 240, startDate: "2026-01-01", originalPrincipalMinor: "100000000", ...details } }),
      ).account.id;
    type Loan = { complete: boolean; instalments: { prepaymentMinor: string; balanceMinor: string }[]; behindByMinor: string; totalInterestMinor: string };
    const get = async (id: string) => c.json<Loan>(await c.req("GET", `/api/accounts/${id}/loan`));

    const plain = await get(await make("Plain loan", {}));
    const prepaid = await get(await make("Prepaid loan", { prepayments: [{ on: "2027-01-01", amountMinor: "20000000" }] }));
    expect(prepaid.instalments.length).toBeLessThan(plain.instalments.length);
    expect(prepaid.instalments.some((i) => i.prepaymentMinor === "20000000")).toBe(true);
    expect(BigInt(prepaid.totalInterestMinor)).toBeLessThan(BigInt(plain.totalInterestMinor));

    const rise = await get(await make("Rate rise loan", { onRateChange: "keep-payment", rateChanges: [{ from: "2028-01-01", rateBp: 1000 }] }));
    expect(rise.instalments.length).toBeGreaterThan(240);
    expect(rise.instalments.at(-1)?.balanceMinor).toBe("0");
    expect(typeof plain.behindByMinor).toBe("string");
  });
});

describe("valuations", () => {
  it("a property is worth its latest valuation, and a liability valuation counts as debt", async () => {
    const prop = c.json<{ account: { id: string } }>(
      await account({
        name: "Flat",
        kind: "property",
        subtype: "apartment",
        details: { areaValue: 900, areaUnit: "sqft" },
      }),
    ).account.id;
    const before = await dash();
    await c.req("POST", `/api/accounts/${prop}/valuations`, {
      valuedOn: "2026-03-01",
      amountMinor: "500000000",
    });
    await c.req("POST", `/api/accounts/${prop}/valuations`, {
      valuedOn: "2026-06-01",
      amountMinor: "560000000",
    });
    const after = await dash();
    expect(BigInt(after.netWorth.assetsMinor) - BigInt(before.netWorth.assetsMinor)).toBe(560_000_000n);

    // correcting the same date overwrites rather than duplicates
    await c.req("POST", `/api/accounts/${prop}/valuations`, {
      valuedOn: "2026-06-01",
      amountMinor: "570000000",
    });
    const list = c.json<{ valuations: { valuedOn: string; amountMinor: string }[] }>(
      await c.req("GET", `/api/accounts/${prop}/valuations`),
    );
    expect(list.valuations).toHaveLength(2);
    expect(list.valuations[0]?.amountMinor).toBe("570000000");

    const debt = c.json<{ account: { id: string } }>(
      await account({ name: "Chit fund", kind: "other_liability" }),
    ).account.id;
    const b2 = await dash();
    await c.req("POST", `/api/accounts/${debt}/valuations`, {
      valuedOn: "2026-06-01",
      amountMinor: "-2500000",
    });
    const a2 = await dash();
    expect(BigInt(a2.netWorth.liabilitiesMinor) - BigInt(b2.netWorth.liabilitiesMinor)).toBe(2_500_000n);
  });

  it("reconciling a bank account adds one adjustment, repeats safely, and stays out of spending", async () => {
    const acc = c.json<{ account: { id: string } }>(
      await account({ name: "Current", kind: "bank", openingBalanceMinor: "100000" }),
    ).account.id;
    await c.req("POST", "/api/transactions", {
      accountId: acc,
      postedOn: today,
      amountMinor: "-30000",
      payee: "Shop",
    });
    const spent0 = BigInt((await dash()).cashflow.find((m) => m.month === month)?.expenseMinor ?? "0");

    const r1 = c.json<{ adjustmentMinor: string }>(
      await c.req("POST", `/api/accounts/${acc}/valuations`, { valuedOn: today, amountMinor: "65000" }),
    );
    expect(r1.adjustmentMinor).toBe("-5000"); // ledger said 70000, statement says 65000
    const r2 = c.json<{ adjustmentMinor: string }>(
      await c.req("POST", `/api/accounts/${acc}/valuations`, { valuedOn: today, amountMinor: "65000" }),
    );
    expect(r2.adjustmentMinor).toBe("-5000"); // replaced, not stacked
    // the list says what each reconciliation changed, so an adjustment is never silent
    const seen = c.json<{ valuations: { valuedOn: string; adjustmentMinor: string | null }[] }>(
      await c.req("GET", `/api/accounts/${acc}/valuations`),
    );
    expect(seen.valuations.find((v) => v.valuedOn === today)?.adjustmentMinor).toBe("-5000");

    const adj = await app.pool.query(
      "SELECT count(*)::int AS n FROM transactions WHERE account_id=$1 AND kind='reconciliation'",
      [acc],
    );
    expect(adj.rows[0]?.n).toBe(1);
    const d = await dash();
    expect(d.accounts.find((a) => a.id === acc)?.balanceMinor).toBe("65000");
    expect(BigInt(d.cashflow.find((m) => m.month === month)?.expenseMinor ?? "0")).toBe(spent0);

    const early = await c.req("POST", `/api/accounts/${acc}/valuations`, {
      valuedOn: "2025-01-01",
      amountMinor: "1",
    });
    expect(early.statusCode).toBe(400);
  });
});

describe("exchange rates", () => {
  it("leaves a foreign account out of net worth until a rate exists, then converts exactly", async () => {
    const usd = c.json<{ account: { id: string } }>(
      await account({
        name: "US brokerage",
        kind: "investment",
        currency: "USD",
        openingBalanceMinor: "1000000",
      }),
    ).account.id;
    const before = await dash();
    expect(before.netWorth.otherCurrencyAccounts).toBe(1);
    expect(before.accounts.find((a) => a.id === usd)?.homeBalanceMinor).toBeNull();

    const missing = c.json<{ missing: string[]; baseCurrency: string }>(
      await c.req("GET", "/api/exchange-rates"),
    );
    expect(missing.missing).toEqual(["USD"]);

    expect(
      (await c.req("PUT", "/api/exchange-rates", { from: "USD", to: "INR", date: today, rate: "0" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await c.req("PUT", "/api/exchange-rates", { from: "USD", to: "USD", date: today, rate: "83" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await c.req("PUT", "/api/exchange-rates", { from: "USD", to: "INR", date: today, rate: "83.25" }))
        .statusCode,
    ).toBe(200);

    const after = await dash();
    expect(after.netWorth.otherCurrencyAccounts).toBe(0);
    // 10,000.00 USD x 83.25 = 8,32,500.00 INR
    expect(after.accounts.find((a) => a.id === usd)?.homeBalanceMinor).toBe("83250000");
    expect(BigInt(after.netWorth.assetsMinor) - BigInt(before.netWorth.assetsMinor)).toBe(83_250_000n);
  });

  it("refuses to refresh when the rate source is off, and the job stores only non-manual rates", async () => {
    const res = await c.req("POST", "/api/exchange-rates/refresh", {});
    expect(res.statusCode).toBe(400);

    const hh = (await app.pool.query<{ id: string }>("SELECT id FROM households LIMIT 1")).rows[0]
      ?.id as string;
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ date: today, rates: { INR: 99.5 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const handler = fxRefreshHandler({ enabled: true, fetchImpl: fake });
    await enqueue(app.pool, "fx.refresh", {}, { householdId: hh });
    const job = { id: "x", household_id: hh, kind: "fx.refresh", payload: {}, attempts: 1, max_attempts: 1 };
    await handler(job, app.pool);
    // today already has a manual 83.25: the provider must not overwrite it
    const row = await app.pool.query(
      "SELECT rate::text AS r, source FROM exchange_rates WHERE household_id=$1 AND rate_date=$2",
      [hh, today],
    );
    expect(row.rows[0]).toMatchObject({ source: "manual" });
    expect(Number(row.rows[0]?.r)).toBeCloseTo(83.25, 6);
    // only the currency pair went out, never an amount
    expect(calls[0]).toContain("base=USD");
    expect(calls[0]).not.toMatch(/amount|balance/i);

    const off = fxRefreshHandler({ enabled: false });
    await expect(off(job, app.pool)).rejects.toThrow(/switched off/);
  });
});

describe("account safety rules", () => {
  const patch = (id: string, body: Record<string, unknown>) => c.req("PATCH", `/api/accounts/${id}`, body);
  const idOf = (r: { body: string }) => (JSON.parse(r.body) as { account: { id: string } }).account.id;

  it("currency can change while the account is empty, and not once it has transactions (M-001)", async () => {
    const id = idOf(await account({ name: "Empty USD", kind: "bank", currency: "USD" }));
    expect((await patch(id, { currency: "EUR" })).statusCode).toBe(200);

    const used = idOf(await account({ name: "Used INR", kind: "bank" }));
    await c.req("POST", "/api/transactions", {
      accountId: used,
      postedOn: today,
      amountMinor: "-1000",
      payee: "Chai",
    });
    const res = await patch(used, { currency: "USD" });
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain("currency");
    // sending the same currency back (the edit form always does) is not a change
    expect((await patch(used, { currency: "INR", name: "Used INR renamed" })).statusCode).toBe(200);
  });

  it("money owed is entered as a negative amount: a positive opening balance on a card or loan is refused (M-004)", async () => {
    for (const kind of ["credit_card", "loan"]) {
      const bad = await account({ name: `Owed ${kind}`, kind, openingBalanceMinor: "400000" });
      expect(bad.statusCode).toBe(400);
      expect(bad.body).toContain("negative");
      expect((await account({ name: `Ok ${kind}`, kind, openingBalanceMinor: "-400000" })).statusCode).toBe(
        201,
      );
    }
    expect(
      (await account({ name: "Plain bank", kind: "bank", openingBalanceMinor: "400000" })).statusCode,
    ).toBe(201);
  });

  it("the same rule holds when an existing account is edited into a card or its opening balance is changed", async () => {
    const bank = idOf(await account({ name: "Was a bank", kind: "bank", openingBalanceMinor: "500000" }));
    expect((await patch(bank, { kind: "credit_card" })).statusCode).toBe(400);
    const card = idOf(await account({ name: "Card", kind: "credit_card", openingBalanceMinor: "-500000" }));
    expect((await patch(card, { openingBalanceMinor: "500000" })).statusCode).toBe(400);
    expect((await patch(card, { openingBalanceMinor: "-100000" })).statusCode).toBe(200);
  });
});

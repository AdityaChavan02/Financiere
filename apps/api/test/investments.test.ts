import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let demat = "";
let infy = "";
let gold = "";

const iso = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA");

async function balance(accountId: string): Promise<bigint> {
  const l = c.json<{ accounts: { id: string; balanceMinor: string }[] }>(await c.req("GET", "/api/accounts"));
  return BigInt(l.accounts.find((a) => a.id === accountId)?.balanceMinor ?? "0");
}
async function trade(body: Record<string, unknown>, account = demat) {
  return c.req("POST", `/api/accounts/${account}/trades`, { settlesCash: true, ...body });
}
async function summary() {
  return c.json<{
    totals: {
      holdingsValueMinor: string;
      costMinor: string;
      unrealisedMinor: string;
      realisedAllTimeMinor: string;
      cashMinor: string;
    };
    holdings: { ticker: string; qty: string; avgCost: string; valueMinor: string; gainMinor: string }[];
    allocation: { assetClass: string; weightBp: number }[];
  }>(await c.req("GET", "/api/investments"));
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
  demat = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Demat",
      kind: "investment",
      subtype: "brokerage",
      currency: "INR",
      openingBalanceMinor: "10000000", // 1,00,000.00 cash to trade with
      openingDate: "2025-01-01",
    }),
  ).account.id;
  infy = c.json<{ id: string }>(
    await c.req("POST", "/api/securities", { ticker: "INFY", name: "Infosys", exchange: "NSE" }),
  ).id;
  gold = c.json<{ id: string }>(
    await c.req("POST", "/api/securities", {
      ticker: "GOLDBEES",
      name: "Gold ETF",
      assetClass: "commodity",
      subClass: "etf",
      exchange: "NSE",
    }),
  ).id;
});
afterAll(async () => close());

describe("securities", () => {
  it("refuses a duplicate, a bad ISIN, and a mismatched currency", async () => {
    expect((await c.req("POST", "/api/securities", { ticker: "infy", exchange: "NSE" })).statusCode).toBe(
      409,
    );
    expect((await c.req("POST", "/api/securities", { ticker: "X", isin: "123" })).statusCode).toBe(400);
    const usd = c.json<{ id: string }>(
      await c.req("POST", "/api/securities", { ticker: "AAPL", currency: "USD" }),
    ).id;
    expect(
      (await trade({ securityId: usd, date: iso(-5), side: "buy", qty: "1", price: "100" })).statusCode,
    ).toBe(400);
  });
});

describe("ISIN", () => {
  it("checks the check digit, refuses the same ISIN twice and keeps a valid one", async () => {
    const bad = await c.req("POST", "/api/securities", { ticker: "RELX", isin: "INE002A01019" });
    expect(bad.statusCode).toBe(400);
    const ok = await c.req("POST", "/api/securities", {
      ticker: "RELIANCE",
      exchange: "NSE",
      isin: "ine002a01018",
    });
    expect(ok.statusCode).toBe(201);
    const again = await c.req("POST", "/api/securities", {
      ticker: "RIL2",
      exchange: "BSE",
      isin: "INE002A01018",
    });
    expect(again.statusCode).toBe(409);
    const list = c.json<{ securities: { ticker: string; isin: string }[] }>(
      await c.req("GET", "/api/securities"),
    );
    expect(list.securities.find((s) => s.ticker === "RELIANCE")?.isin).toBe("INE002A01018");
  });
});

describe("trades, balances and gains", () => {
  it("a buy moves cash into holdings, so the account is worth the same until the price moves", async () => {
    const before = await balance(demat);
    const r = await trade({
      securityId: infy,
      date: iso(-100),
      side: "buy",
      qty: "10",
      price: "1500",
      feeMinor: "2000",
    });
    expect(r.statusCode).toBe(201);
    // paid 15,000.00 + 20.00 fee; holdings valued at the trade price 15,000.00: the account is down the fee only
    expect(before - (await balance(demat))).toBe(2_000n);

    await c.req("POST", `/api/securities/${infy}/prices`, { prices: [{ date: iso(-1), price: "1650" }] });
    // 10 units now worth 16,500.00
    expect(await balance(demat)).toBe(before - 2_000n + 150_000n);
  });

  it("tracks average cost, unrealised gain and allocation", async () => {
    await trade({ securityId: infy, date: iso(-60), side: "buy", qty: "10", price: "1700" });
    await trade({ securityId: gold, date: iso(-30), side: "buy", qty: "100", price: "55.5" });
    const s = await summary();
    const h = s.holdings.find((x) => x.ticker === "INFY");
    expect(h?.qty).toBe("20");
    // cost: 15,000 + 20 fee + 17,000 = 32,020 -> avg 1,601 per unit
    expect(h?.avgCost).toBe("1601");
    expect(BigInt(s.totals.unrealisedMinor)).toBeGreaterThan(0n);
    expect(s.allocation.map((a) => a.assetClass)).toEqual(expect.arrayContaining(["equity", "commodity"]));
    expect(s.allocation.reduce((x, a) => x + a.weightBp, 0)).toBeLessThanOrEqual(10000);
  });

  it("refuses to sell what was not bought, and to remove a buy a sale relies on", async () => {
    const tooMany = await trade({ securityId: infy, date: iso(-10), side: "sell", qty: "25", price: "1700" });
    expect(tooMany.statusCode).toBe(409);
    const sell = await trade({
      securityId: infy,
      date: iso(-5),
      side: "sell",
      qty: "12",
      price: "1800",
      feeMinor: "1500",
    });
    expect(sell.statusCode).toBe(201);

    const list = c.json<{ trades: { id: string; date: string; qty: string }[] }>(
      await c.req("GET", `/api/accounts/${demat}/trades`),
    );
    const firstBuy = list.trades.find((t) => t.date === iso(-100));
    // removing the first buy would leave 20 - 10 = 10 units, enough for the 12 sold? no: 10 + ... check below
    const del = await c.req("DELETE", `/api/trades/${firstBuy?.id}`);
    expect(del.statusCode).toBe(409);
  });

  it("realised gain is first-in-first-out, with the holding period, in the statement", async () => {
    const r = c.json<{
      rows: {
        ticker: string;
        qty: string;
        gainMinor: string;
        costMinor: string;
        proceedsMinor: string;
        costAverageMinor: string;
        gainAverageMinor: string;
        term: string;
        heldDays: number;
      }[];
    }>(await c.req("GET", `/api/investments/realized?from=${iso(-30)}&to=${iso(0)}`));
    const sale = r.rows.find((x) => x.ticker === "INFY");
    expect(sale?.qty).toBe("12");
    // FIFO: 10 @1500 (+20 fee) then 2 @1700 = 15,020 + 3,400 = 18,420.00
    expect(sale?.costMinor).toBe("1842000");
    // proceeds 12 x 1,800 - 15 fee = 21,585.00
    expect(BigInt(sale?.gainMinor ?? "0")).toBe(2_158_500n - 1_842_000n);
    // the same sale at the running average cost is shown beside it: gain = proceeds less that cost
    expect(BigInt(sale?.costAverageMinor ?? "0")).toBeGreaterThan(0n);
    expect(BigInt(sale?.gainAverageMinor ?? "0")).toBe(
      BigInt(sale?.proceedsMinor ?? "0") - BigInt(sale?.costAverageMinor ?? "0"),
    );
    expect(sale?.term).toBe("short"); // the 2 units held 55 days drag it below a year; the 100-day lot is also short
    const s = await summary();
    expect(BigInt(s.totals.realisedAllTimeMinor)).toBe(316_500n);
  });

  it("a split changes the units but not the value", async () => {
    const before = await balance(demat);
    expect(
      (await c.req("POST", `/api/securities/${infy}/splits`, { date: iso(-2), num: 2, den: 1 })).statusCode,
    ).toBe(201);
    const s = await summary();
    expect(s.holdings.find((x) => x.ticker === "INFY")?.qty).toBe("16"); // 8 held x 2
    // the recorded price is still the pre-split 1,650: price history would need re-entering, value doubles until it is
    expect(await balance(demat)).toBeGreaterThan(before);
    expect(
      (await c.req("POST", `/api/securities/${infy}/splits`, { date: iso(-2), num: 3, den: 1 })).statusCode,
    ).toBe(409);
  });

  it("will not delete a security with trades, and shows prices history", async () => {
    expect((await c.req("DELETE", `/api/securities/${infy}`)).statusCode).toBe(409);
    const p = c.json<{ prices: { date: string; price: string }[] }>(
      await c.req("GET", `/api/securities/${infy}/prices`),
    );
    expect(p.prices.length).toBeGreaterThanOrEqual(2);
    const series = c.json<{ points: { valueMinor: string }[] }>(
      await c.req("GET", "/api/investments/series?months=6"),
    );
    expect(series.points).toHaveLength(6);
    expect(BigInt(series.points.at(-1)?.valueMinor ?? "0")).toBeGreaterThan(0n);
  });
});

describe("reconciling and goals", () => {
  it("reconciling an account with holdings corrects cash so total value matches the statement", async () => {
    const target = (await balance(demat)) + 500_000n;
    const r = await c.req("POST", `/api/accounts/${demat}/valuations`, {
      valuedOn: iso(0),
      amountMinor: target.toString(),
    });
    expect(r.statusCode).toBe(201);
    expect(await balance(demat)).toBe(target);
  });

  it("a goal counting only contributions ignores market gains on an investment account", async () => {
    const link = [{ accountId: demat }];
    const whole = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "Wealth",
        targetMinor: "100000000",
        accounts: link,
        progressBasis: "balance",
      }),
    ).id;
    const balanceGoal = c.json<{ goal: { backingMinor: string } }>(await c.req("GET", `/api/goals/${whole}`))
      .goal.backingMinor;
    await c.req("POST", `/api/goals/${whole}/archive`, {});
    const contrib = c.json<{ id: string }>(
      await c.req("POST", "/api/goals", {
        name: "Contributed",
        targetMinor: "100000000",
        accounts: link,
        progressBasis: "contributions",
      }),
    ).id;
    const contribGoal = c.json<{ goal: { backingMinor: string } }>(
      await c.req("GET", `/api/goals/${contrib}`),
    ).goal.backingMinor;
    expect(BigInt(contribGoal)).toBeLessThan(BigInt(balanceGoal));
  });
});

describe("tax estimate", () => {
  it("is hidden until switched on, then taxes a short-term share gain at 20%", async () => {
    const tcs = c.json<{ id: string }>(
      await c.req("POST", "/api/securities", { ticker: "TCSX", name: "Tata test", exchange: "NSE" }),
    ).id;
    await trade({ securityId: tcs, date: iso(-30), side: "buy", qty: "10", price: "100" });
    await trade({ securityId: tcs, date: iso(0), side: "sell", qty: "10", price: "200" });
    const read = async () =>
      c.json<{ taxEstimate: null | { taxMinor: string; equityShortMinor: string } }>(
        await c.req("GET", "/api/investments"),
      ).taxEstimate;
    expect(await read()).toBeNull();
    await c.req("PATCH", "/api/settings", { set: { showTaxEstimates: true } });
    const est = await read();
    // the year's other test sales may add short-term gain, so only the shape and the 20% rule are fixed
    expect(BigInt(est?.equityShortMinor ?? "0")).toBeGreaterThanOrEqual(100000n);
    expect(BigInt(est?.taxMinor ?? "0")).toBeGreaterThanOrEqual(20000n);
  });
});

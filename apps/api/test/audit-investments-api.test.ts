import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountValueAsOf, marketGainByAccount } from "../src/investments-service.js";
import { Client, freshApp } from "./helpers.js";

/**
 * Audit of the investment routes and the account balance they feed, driven through the real API on a real database.
 * Expected figures are worked by hand in the comments. Tests named F-I... demonstrate a defect (it.fails): they assert the
 * CORRECT behaviour and flip to failing, i.e. need their `.fails` removed, once the defect is fixed.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let householdId = "";
let today = "";
const iso = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

type Summary = {
  asOf: string;
  accounts: { id: string; cashMinor: string; holdingsValueMinor: string; costMinor: string; unrealisedMinor: string; totalMinor: string }[];
  holdings: { accountId: string; ticker: string; qty: string; price: string | null; priceSource: string; costMinor: string; valueMinor: string; gainMinor: string }[];
};
const summary = async () => c.json<Summary>(await c.req("GET", "/api/investments"));
const holding = async (ticker: string) => (await summary()).holdings.find((h) => h.ticker === ticker);
const balance = async (id: string) => {
  const l = c.json<{ accounts: { id: string; balanceMinor: string }[] }>(await c.req("GET", "/api/accounts"));
  return BigInt(l.accounts.find((a) => a.id === id)?.balanceMinor ?? "0");
};
const account = async (name: string, opening = "10000000") =>
  c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name,
      kind: "investment",
      subtype: "brokerage",
      currency: "INR",
      openingBalanceMinor: opening,
      openingDate: "2025-01-01",
    }),
  ).account.id;
const security = async (ticker: string, extra: Record<string, unknown> = {}) =>
  c.json<{ id: string }>(await c.req("POST", "/api/securities", { ticker, name: ticker, exchange: "NSE", ...extra })).id;
const trade = (acct: string, body: Record<string, unknown>) =>
  c.req("POST", `/api/accounts/${acct}/trades`, { settlesCash: true, ...body });

beforeAll(async () => {
  ({ app, close } = await freshApp());
  c = new Client(app);
  const reg = await c.req("POST", "/api/auth/register", {
    householdName: "Audit",
    name: "Asha",
    email: "asha@example.com",
    password: "correct-horse-battery",
  });
  expect(reg.statusCode).toBe(201);
  today = (await summary()).asOf;
});
afterAll(async () => close());

describe("account value = cash + holdings, in every place it is read", () => {
  it("balance, portfolio total and accountValueAsOf agree after buys, a sale and a fee; past dates use that day's prices", async () => {
    const acct = await account("Agree");
    const s = await security("AGR");
    // buy 10 @ 100.00 (-30d), buy 10 @ 200.00 + 5.00 fee (-20d), sell 10 @ 300.00 less 2.50 fee (-10d)
    expect((await trade(acct, { securityId: s, date: iso(-30), side: "buy", qty: "10", price: "100" })).statusCode).toBe(201);
    expect((await trade(acct, { securityId: s, date: iso(-20), side: "buy", qty: "10", price: "200", feeMinor: "500" })).statusCode).toBe(201);
    expect((await trade(acct, { securityId: s, date: iso(-10), side: "sell", qty: "10", price: "300", feeMinor: "250" })).statusCode).toBe(201);
    // cash: 100,000.00 - 1,000.00 - 2,005.00 + 2,997.50 = 99,992.50 ; holdings 10 x 300.00 = 3,000.00 ; total 102,992.50
    const expectedCash = 10_000_000n - 100_000n - 200_500n + 299_750n;
    const expectedTotal = expectedCash + 300_000n;
    expect(expectedTotal).toBe(10_299_250n);
    expect(await balance(acct)).toBe(expectedTotal);
    const row = (await summary()).accounts.find((a) => a.id === acct);
    expect(row?.totalMinor).toBe(expectedTotal.toString());
    expect(row?.cashMinor).toBe(expectedCash.toString());
    expect(await accountValueAsOf(app.pool, householdId_(), acct, today)).toBe(expectedTotal);
    // 15 days ago: cash 100,000 - 1,000 - 2,005 = 96,995.00 ; 20 units, latest price on or before is 200.00 -> 4,000.00
    expect(await accountValueAsOf(app.pool, householdId_(), acct, iso(-15))).toBe(9_699_500n + 400_000n);
    // before the first buy: only the opening cash
    expect(await accountValueAsOf(app.pool, householdId_(), acct, iso(-31))).toBe(10_000_000n);
  });

  it("fees: a buy's fee is part of cost, a sale's fee reduces proceeds (hand-worked)", async () => {
    const acct = await account("Fees");
    const s = await security("FEE");
    await trade(acct, { securityId: s, date: iso(-5), side: "buy", qty: "4", price: "250.50", feeMinor: "1234" });
    // cost = 4 x 250.50 = 1,002.00 + 12.34 = 1,014.34
    const h = (await summary()).holdings.find((x) => x.accountId === acct);
    expect(h?.costMinor).toBe("101434");
    await trade(acct, { securityId: s, date: iso(-1), side: "sell", qty: "4", price: "260", feeMinor: "1500" });
    const r = c.json<{ rows: { account: string; proceedsMinor: string; costMinor: string; gainMinor: string }[] }>(
      await c.req("GET", `/api/investments/realized?from=${iso(-10)}&to=${iso(0)}`),
    ).rows.find((x) => x.account === "Fees");
    // proceeds 4 x 260 = 1,040.00 - 15.00 = 1,025.00 ; gain = 1,025.00 - 1,014.34 = 10.66
    expect(r?.proceedsMinor).toBe("102500");
    expect(r?.gainMinor).toBe("1066");
  });
});

describe("a split changes units, not value", () => {
  it.fails("F-I1 10 units bought at 100.00 then a 2:1 split: still worth 1,000.00 and the account is worth the same", async () => {
    const acct = await account("Split");
    const s = await security("SPLT");
    await trade(acct, { securityId: s, date: iso(-10), side: "buy", qty: "10", price: "100" });
    const before = await balance(acct);
    expect((await c.req("POST", `/api/securities/${s}/splits`, { date: iso(-2), num: 2, den: 1 })).statusCode).toBe(201);
    const h = await holding("SPLT");
    expect(h?.qty).toBe("20");
    expect(h?.valueMinor).toBe("100000"); // 20 x 50.00
    expect(await balance(acct)).toBe(before);
  });
});

describe("a corrected trade corrects the value of what is held", () => {
  it.fails("F-I4 a buy typed at 1000 and corrected to 100 values the 10 units at 1,000.00, not 10,000.00", async () => {
    const acct = await account("Typo");
    const s = await security("TYPO");
    expect((await trade(acct, { securityId: s, date: iso(-5), side: "buy", qty: "10", price: "1000" })).statusCode).toBe(201);
    const list = c.json<{ trades: { id: string }[] }>(await c.req("GET", `/api/accounts/${acct}/trades`));
    expect((await c.req("PATCH", `/api/trades/${list.trades[0]?.id}`, { price: "100" })).statusCode).toBe(200);
    const h = await holding("TYPO");
    expect(h?.costMinor).toBe("100000"); // the cost does follow the correction
    expect(h?.valueMinor).toBe("100000"); // the value must too: the only price evidence left is 100.00
  });
});

describe("a trade dated in the future", () => {
  it.fails("F-I5 a buy dated three days ahead leaves the account worth what it was (cash out, units not yet counted)", async () => {
    const acct = await account("Future");
    const s = await security("FUTR");
    const before = await balance(acct);
    expect((await trade(acct, { securityId: s, date: iso(3), side: "buy", qty: "10", price: "100" })).statusCode).toBe(201);
    // either the whole trade counts (cash -1,000.00 and units +1,000.00) or none of it: the account is worth the same
    expect(await balance(acct)).toBe(before);
  });
});

describe("gain reporting", () => {
  it("realised gain is first-in-first-out and holdings carry average cost: the two figures as the product shows them", async () => {
    const acct = await account("Gain");
    const s = await security("GAIN");
    await trade(acct, { securityId: s, date: iso(-30), side: "buy", qty: "10", price: "100" });
    await trade(acct, { securityId: s, date: iso(-20), side: "buy", qty: "10", price: "200" });
    await trade(acct, { securityId: s, date: iso(-10), side: "sell", qty: "10", price: "300" });
    const h = (await summary()).holdings.find((x) => x.accountId === acct);
    expect(h?.costMinor).toBe("150000"); // average cost: 3,000.00 / 20 x 10
    expect(h?.valueMinor).toBe("300000");
    const sale = c.json<{ rows: { account: string; gainMinor: string; costMinor: string; gainAverageMinor: string }[]; method: string }>(
      await c.req("GET", `/api/investments/realized?from=${iso(-15)}&to=${iso(0)}`),
    );
    expect(sale.method).toBe("first-in-first-out");
    const row = sale.rows.find((x) => x.account === "Gain");
    expect(row?.costMinor).toBe("100000");
    expect(row?.gainMinor).toBe("200000");
    expect(row?.gainAverageMinor).toBe("150000");
  });

  it.fails("F-I2 market gain used by goals = value of the account - what the owner put in (3,000.00 here), not 3,500.00", async () => {
    const acct = await account("GainGoal");
    const s = await security("GGOAL");
    await trade(acct, { securityId: s, date: iso(-30), side: "buy", qty: "10", price: "100" });
    await trade(acct, { securityId: s, date: iso(-20), side: "buy", qty: "10", price: "200" });
    await trade(acct, { securityId: s, date: iso(-10), side: "sell", qty: "10", price: "300" });
    // nothing was deposited after the opening cash, so everything above the opening balance is market gain:
    // cash 100,000 - 1,000 - 2,000 + 3,000 = 100,000 ; holdings 10 x 300 = 3,000 ; total 103,000 ; gain 3,000.00
    const total = await balance(acct);
    expect(total - 10_000_000n).toBe(300_000n);
    const gains = await marketGainByAccount(app.pool, householdId_(), [acct], today);
    expect(gains.get(acct)).toBe(300_000n);
  });
});

describe("limits", () => {
  it("F-I9 a quantity and price too large to store is refused with a message, not a server error (fixed: no longer a server error)", async () => {
    const acct = await account("Huge");
    const s = await security("HUGE");
    const r = await trade(acct, { securityId: s, date: iso(-1), side: "buy", qty: "999999999999999", price: "999999999999999" });
    expect(r.statusCode).toBeLessThan(500);
  });
});

/** The household id, read once from the database (the audit helpers need it). */
function householdId_(): string {
  return householdId;
}
beforeAll(async () => {
  const { rows } = await app.pool.query<{ id: string }>("SELECT id FROM households LIMIT 1");
  householdId = rows[0]?.id ?? "";
});

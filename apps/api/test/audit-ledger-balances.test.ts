import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * Financial-logic audit, area LEDGER AND BALANCES (balances, the running-total trigger, transfers, exclusions).
 *
 * Rule being checked (skill financial-logic-audit, "What good looks like"): a balance is the opening balance plus every
 * transaction up to and including today; a transfer changes no net worth; a number shown in two places is one number.
 *
 * `it(...)` proves behaviour that is right. `it.fails("F-Ln ...")` states the CORRECT behaviour of a defect that is still
 * in the code: it passes while the defect exists and turns red (then must be changed to `it`) when the defect is fixed.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let seq = 0;

const today = new Date().toLocaleDateString("en-CA");
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function household(label: string): Promise<Client> {
  const c = new Client(app);
  seq += 1;
  const r = await c.req("POST", "/api/auth/register", {
    householdName: `Audit ${label}`,
    name: "Auditor",
    email: `audit.${label}.${seq}@example.com`,
    password: "correct-horse-battery",
    currency: "INR",
    acceptNotice: true,
  });
  expect(r.statusCode, r.body).toBe(201);
  return c;
}

async function account(
  c: Client,
  name: string,
  o: { kind?: string; opening?: string; openingDate?: string; currency?: string; excludeFromReports?: boolean } = {},
): Promise<string> {
  const r = await c.req("POST", "/api/accounts", {
    name,
    kind: o.kind ?? "bank",
    currency: o.currency ?? "INR",
    openingBalanceMinor: o.opening ?? "0",
    openingDate: o.openingDate ?? "2020-01-01",
    excludeFromReports: o.excludeFromReports ?? false,
  });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ account: { id: string } }>(r).account.id;
}

async function tx(c: Client, accountId: string, postedOn: string, amountMinor: string, payee = "x"): Promise<string> {
  const r = await c.req("POST", "/api/transactions", { accountId, postedOn, amountMinor, payee });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
}

async function balance(c: Client, id: string): Promise<bigint> {
  const list = c.json<{ accounts: { id: string; balanceMinor: string }[] }>(await c.req("GET", "/api/accounts")).accounts;
  return BigInt((list.find((a) => a.id === id) as { balanceMinor: string }).balanceMinor);
}

/** Opening balance plus the transactions dated on or before `date`, worked out independently from the transaction list. */
async function booksOn(c: Client, id: string, date: string): Promise<bigint> {
  const acct = c.json<{ accounts: { id: string; openingBalanceMinor: string }[] }>(await c.req("GET", "/api/accounts")).accounts.find(
    (a) => a.id === id,
  ) as { openingBalanceMinor: string };
  const rows = c.json<{ transactions: { amountMinor: string }[] }>(
    await c.req("GET", `/api/transactions?accountId=${id}&to=${date}&limit=500`),
  ).transactions;
  return rows.reduce((s, t) => s + BigInt(t.amountMinor), BigInt(acct.openingBalanceMinor));
}

const dash = async (c: Client, asOf: string) =>
  c.json<{
    cashflow: { month: string; incomeMinor: string; expenseMinor: string }[];
    netWorth: { netMinor: string; otherCurrencyAccounts: number };
  }>(await c.req("GET", `/api/reports/dashboard?months=1&asOf=${asOf}`));

beforeAll(async () => {
  ({ app, close } = await freshApp({ REGISTRATION: "open", LOGIN_RATE_LIMIT_PER_MINUTE: "1000", RATE_LIMIT_PER_MINUTE: "1000000" }));
}, 120_000);
afterAll(async () => close());

// ------------------------------------------------------------------------------------------------------------------
describe("account_totals trigger: every path keeps the stored total equal to the real sum", () => {
  // mulberry32: a small seeded generator, so a failure can be replayed
  const rng = (seed: number) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const drift = async () =>
    (
      await app.pool.query(
        `SELECT a.id FROM accounts a LEFT JOIN account_totals t ON t.account_id = a.id
          WHERE COALESCE(t.total_minor, 0) <> COALESCE((SELECT sum(x.amount_minor) FROM transactions x WHERE x.account_id = a.id), 0)
             OR COALESCE(t.tx_count, 0) <> (SELECT count(*) FROM transactions x WHERE x.account_id = a.id)`,
      )
    ).rowCount;

  it("insert, edit amount, move to another account and delete (single and bulk) never leave a drift", async () => {
    const c = await household("trigger");
    const ids = [await account(c, "A", { opening: "100000" }), await account(c, "B", { opening: "-50000" }), await account(c, "C")];
    const hh = (await app.pool.query<{ household_id: string }>("SELECT household_id FROM accounts WHERE id = $1", [ids[0]])).rows[0]
      ?.household_id as string;
    const next = rng(20261101);
    const pick = <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)] as T;
    const amount = () => BigInt(Math.floor(next() * 2_000_001) - 1_000_000).toString();

    for (let step = 1; step <= 400; step++) {
      const r = next();
      const have = (await app.pool.query<{ id: string }>("SELECT id FROM transactions WHERE household_id = $1", [hh])).rows;
      if (r < 0.5 || have.length < 5) {
        await app.pool.query("INSERT INTO transactions (household_id, account_id, posted_on, amount_minor) VALUES ($1,$2,'2026-03-01',$3)", [
          hh,
          pick(ids),
          amount(),
        ]);
      } else if (r < 0.68) {
        await app.pool.query("UPDATE transactions SET amount_minor = $2 WHERE id = $1", [pick(have).id, amount()]);
      } else if (r < 0.82) {
        await app.pool.query("UPDATE transactions SET account_id = $2 WHERE id = $1", [pick(have).id, pick(ids)]);
      } else if (r < 0.9) {
        // a bulk move and a bulk edit in one statement each
        await app.pool.query("UPDATE transactions SET account_id = $2 WHERE household_id = $1 AND id = ANY($3::uuid[])", [
          hh,
          pick(ids),
          have.slice(0, 7).map((x) => x.id),
        ]);
        await app.pool.query("UPDATE transactions SET amount_minor = amount_minor + 1 WHERE household_id = $1", [hh]);
      } else {
        await app.pool.query("DELETE FROM transactions WHERE id = ANY($1::uuid[])", [[pick(have).id, pick(have).id]]);
      }
      if (step % 25 === 0) expect(await drift(), `drift after step ${step}`).toBe(0);
    }
    expect(await drift()).toBe(0);
    // and what the screen shows is opening + the real sum, for each of the three accounts
    for (const id of ids) {
      const real = (await app.pool.query<{ b: string }>(
        "SELECT (a.opening_balance_minor + COALESCE((SELECT sum(amount_minor) FROM transactions t WHERE t.account_id = a.id), 0))::text AS b FROM accounts a WHERE a.id = $1",
        [id],
      )).rows[0]?.b as string;
      expect((await balance(c, id)).toString()).toBe(real);
    }
  }, 120_000);

  it("a row edited with no change to amount or account leaves the total and the count alone", async () => {
    const c = await household("noop");
    const a = await account(c, "A", { opening: "0" });
    const id = await tx(c, a, "2026-03-01", "12345");
    await app.pool.query("UPDATE transactions SET amount_minor = amount_minor, payee = 'edited' WHERE id = $1", [id]);
    expect(await balance(c, a)).toBe(12345n);
    expect((await app.pool.query("SELECT tx_count::int AS n FROM account_totals WHERE account_id = $1", [a])).rows[0]?.n).toBe(1);
  });

  it("amounts beyond 2^53 add up exactly (bigint end to end, no float)", async () => {
    const c = await household("huge");
    const a = await account(c, "Huge", { opening: "0" });
    const max = "9007199254740991"; // the largest amount a transaction may hold
    for (let i = 0; i < 3; i++) await tx(c, a, "2026-03-01", max);
    expect((await balance(c, a)).toString()).toBe((3n * 9007199254740991n).toString()); // 27021597764222973
    await tx(c, a, "2026-03-01", "-1");
    expect((await balance(c, a)).toString()).toBe((3n * 9007199254740991n - 1n).toString());
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe("Q1/Q3: what a balance is, with future-dated rows and rows before the opening date", () => {
  it("balance is opening + sum of transactions (independent hand calculation)", async () => {
    const c = await household("sum");
    const a = await account(c, "A", { opening: "250000", openingDate: "2026-01-01" });
    await tx(c, a, "2026-02-01", "100000");
    await tx(c, a, "2026-02-02", "-30050");
    await tx(c, a, "2026-02-03", "-1");
    expect(await balance(c, a)).toBe(250000n + 100000n - 30050n - 1n);
  });

  it.fails("F-L1 a transaction dated in the future is not part of today's balance", async () => {
    const c = await household("future");
    const a = await account(c, "A", { opening: "0" });
    await tx(c, a, addDays(today, -10), "100000"); // +1,000.00 ten days ago
    await tx(c, a, addDays(today, 30), "500000"); // +5,000.00 dated a month from now
    // opening 0 + everything up to and including today = 1,000.00
    expect(await balance(c, a)).toBe(100000n);
  });

  it.fails("F-L1b the dashboard's spending ignores a future row but its net worth counts it: one quantity, two numbers", async () => {
    const c = await household("future2");
    const a = await account(c, "A", { opening: "0" });
    await tx(c, a, "2026-03-10", "100000");
    await tx(c, a, "2026-06-30", "500000"); // after the dashboard's reference date 20/03/2026
    const d = await dash(c, "2026-03-20");
    // as of 20/03/2026 the household holds 1,000.00 (the June credit has not happened yet)
    expect(d.netWorth.netMinor).toBe("100000");
  });

  it.fails("F-L2 a transaction dated before the opening date does not change a balance that already includes that time", async () => {
    const c = await household("preopen");
    // "On 12/10/2026 this account held 1,00,000.00": everything before that date is already inside that figure
    const a = await account(c, "A", { opening: "10000000", openingDate: "2026-10-12" });
    const r = await c.req("POST", "/api/transactions", { accountId: a, postedOn: "2026-09-01", amountMinor: "-200000", payee: "x" });
    // right: refused, or accepted as history without moving the balance. Wrong: 1,00,000.00 - 2,000.00 = 98,000.00
    expect(r.statusCode >= 400 || (await balance(c, a)) === 10000000n).toBe(true);
  });

  it.fails("F-L2b importing a statement for the months before the opening date does not move the balance", async () => {
    const c = await household("preopen2");
    const a = await account(c, "A", { opening: "5059350700", openingDate: "2026-10-12" });
    // a verified September statement: opens 5,82,617.67 and closes 5,15,839.16 (the shape of a real case)
    const res = await c.req("POST", "/api/import/commit", {
      accountId: a,
      filename: "september.csv",
      rows: [
        { line: 2, date: "2026-09-01", description: "ONE", reference: "", amountMinor: "-6000000", balanceMinor: "5822161700" },
        { line: 3, date: "2026-10-08", description: "TWO", reference: "", amountMinor: "-677851", balanceMinor: "5821483849" },
      ],
    });
    expect([201, 422]).toContain(res.statusCode);
    if (res.statusCode === 201) expect(await balance(c, a)).toBe(5059350700n);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe("Q2: what `excluded` and `exclude_from_reports` do", () => {
  it("a transaction marked excluded still moves the balance but is out of income, spending and cash flow", async () => {
    const c = await household("excl");
    const a = await account(c, "A", { opening: "100000" });
    const keep = await tx(c, a, "2026-03-05", "-10000");
    const skip = await tx(c, a, "2026-03-06", "-30000");
    expect((await c.req("PATCH", `/api/transactions/${skip}`, { excluded: true })).statusCode).toBe(200);
    expect(await balance(c, a)).toBe(100000n - 10000n - 30000n); // the money really left
    const d = await dash(c, "2026-03-20");
    expect(d.cashflow[0]?.expenseMinor).toBe("10000"); // but only the first counts as spending
    expect(keep).not.toBe(skip);
  });

  it("an account left out of reports is out of net worth", async () => {
    const c = await household("xnw");
    await account(c, "Friend", { opening: "700000", excludeFromReports: true });
    await account(c, "Mine", { opening: "100000" });
    expect((await dash(c, "2026-03-20")).netWorth.netMinor).toBe("100000");
  });

  it.fails("F-L3 an account left out of net worth AND REPORTS (the screen's own words) is out of spending too", async () => {
    const c = await household("xrep");
    const friend = await account(c, "Friend", { opening: "700000", excludeFromReports: true });
    await tx(c, friend, "2026-03-05", "-50000", "Their rent");
    const d = await dash(c, "2026-03-20");
    // the checkbox says "Leave out of net worth and reports": no spending from that account in this household's reports
    expect(d.cashflow[0]?.expenseMinor).toBe("0");
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe("Q4: transfers and net worth", () => {
  // the sign-up route allows ten a minute per app: each test here gets its own app, so its limit starts again
  beforeEach(async () => {
    await close();
    ({ app, close } = await freshApp({ REGISTRATION: "open", LOGIN_RATE_LIMIT_PER_MINUTE: "1000", RATE_LIMIT_PER_MINUTE: "1000000" }));
  });
  const transfer = (c: Client, from: string, to: string, body: Record<string, unknown>) =>
    c.req("POST", "/api/transactions/transfers", { fromAccountId: from, toAccountId: to, postedOn: "2026-03-05", ...body });

  it("a transfer between two own accounts moves money and changes net worth by exactly nothing", async () => {
    const c = await household("tr1");
    const a = await account(c, "A", { opening: "1000000" });
    const b = await account(c, "B", { opening: "250000" });
    const before = (await dash(c, "2026-03-20")).netWorth.netMinor;
    const res = await transfer(c, a, b, { amountMinor: "300000" });
    expect(res.statusCode, res.body).toBe(201);
    expect(await balance(c, a)).toBe(700000n);
    expect(await balance(c, b)).toBe(550000n);
    const d = await dash(c, "2026-03-20");
    expect(d.netWorth.netMinor).toBe(before);
    expect(d.cashflow[0]?.expenseMinor).toBe("0"); // and it is neither spending nor income
    expect(d.cashflow[0]?.incomeMinor).toBe("0");
    // the two legs net to zero
    const legs = (await app.pool.query<{ s: string; n: string }>(
      "SELECT sum(amount_minor)::text AS s, count(*)::text AS n FROM transactions WHERE transfer_group = $1",
      [c.json<{ transferGroup: string }>(res).transferGroup],
    )).rows[0];
    expect(legs).toEqual({ s: "0", n: "2" });
  });

  it("a fee on a transfer is the only thing that leaves net worth, and it is spending", async () => {
    const c = await household("tr2");
    const a = await account(c, "A", { opening: "1000000" });
    const b = await account(c, "B", { opening: "0" });
    const before = BigInt((await dash(c, "2026-03-20")).netWorth.netMinor);
    expect((await transfer(c, a, b, { amountMinor: "300000", feeMinor: "2950" })).statusCode).toBe(201);
    const d = await dash(c, "2026-03-20");
    expect(BigInt(d.netWorth.netMinor)).toBe(before - 2950n);
    expect(d.cashflow[0]?.expenseMinor).toBe("2950");
  });

  it("deleting one leg removes both and gives both balances back exactly", async () => {
    const c = await household("tr3");
    const a = await account(c, "A", { opening: "1000000" });
    const b = await account(c, "B", { opening: "250000" });
    const res = await transfer(c, a, b, { amountMinor: "123456" });
    const group = c.json<{ transferGroup: string }>(res).transferGroup;
    const leg = (await app.pool.query<{ id: string }>("SELECT id FROM transactions WHERE transfer_group = $1 AND amount_minor < 0", [group])).rows[0]
      ?.id as string;
    const del = await c.req("DELETE", `/api/transactions/${leg}`);
    expect(del.statusCode).toBe(200);
    expect(c.json<{ removed: number }>(del).removed).toBe(2);
    expect(await balance(c, a)).toBe(1000000n);
    expect(await balance(c, b)).toBe(250000n);
  });

  it("two currencies: with a rate, the typed amounts leave net worth unchanged; the screen never guesses a missing rate", async () => {
    const c = await household("tr4");
    const inr = await account(c, "Rupees", { opening: "1000000" });
    const usd = await account(c, "Dollars", { opening: "0", currency: "USD" });
    // no USD rate yet: the dollar account is left out of net worth and is counted as such
    expect((await dash(c, "2026-03-20")).netWorth.otherCurrencyAccounts).toBe(1);
    expect((await c.req("PUT", "/api/exchange-rates", { from: "USD", to: "INR", date: "2026-03-01", rate: "83" })).statusCode).toBe(200);
    const before = (await dash(c, "2026-03-20")).netWorth.netMinor;
    expect((await transfer(c, inr, usd, { amountMinor: "830000" })).statusCode).toBe(400); // different currencies need the amount that arrives
    expect((await transfer(c, inr, usd, { amountMinor: "830000", toAmountMinor: "10000" })).statusCode).toBe(201); // 8,300.00 -> 100.00 at 83
    expect(await balance(c, inr)).toBe(1000000n - 830000n);
    expect(await balance(c, usd)).toBe(10000n);
    expect((await dash(c, "2026-03-20")).netWorth.netMinor).toBe(before);
  });

  it.fails("F-L4 editing one leg of a transfer must not break the other: money cannot leave one account and not arrive", async () => {
    const c = await household("tr5");
    const a = await account(c, "A", { opening: "1000000" });
    const b = await account(c, "B", { opening: "0" });
    const group = c.json<{ transferGroup: string }>(await transfer(c, a, b, { amountMinor: "100000" })).transferGroup;
    const out = (await app.pool.query<{ id: string }>("SELECT id FROM transactions WHERE transfer_group = $1 AND amount_minor < 0", [group])).rows[0]
      ?.id as string;
    const total = (await balance(c, a)) + (await balance(c, b)); // 10,00,000: the household's own money
    await c.req("PATCH", `/api/transactions/${out}`, { amountMinor: "-60000" }); // allowed today
    // right: the edit is refused, or both legs follow it. Either way the two accounts still hold the same total.
    expect((await balance(c, a)) + (await balance(c, b))).toBe(total);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe("Reconciling to a statement balance (the app's existing anchor)", () => {
  // the sign-up route allows ten a minute per app: each test here gets its own app, so its limit starts again
  beforeEach(async () => {
    await close();
    ({ app, close } = await freshApp({ REGISTRATION: "open", LOGIN_RATE_LIMIT_PER_MINUTE: "1000", RATE_LIMIT_PER_MINUTE: "1000000" }));
  });
  const reconcile = (c: Client, id: string, valuedOn: string, amountMinor: string) =>
    c.req("POST", `/api/accounts/${id}/valuations`, { valuedOn, amountMinor });

  it("in date order, each statement figure is the books' figure on its own date, and reconciling twice is a no-op", async () => {
    const c = await household("rec1");
    const a = await account(c, "A", { opening: "0", openingDate: "2026-01-01" });
    await tx(c, a, "2026-01-10", "10000");
    await tx(c, a, "2026-01-20", "5000");
    expect((await reconcile(c, a, "2026-01-15", "40000")).statusCode).toBe(201);
    expect((await reconcile(c, a, "2026-01-31", "100000")).statusCode).toBe(201);
    expect((await reconcile(c, a, "2026-01-31", "100000")).statusCode).toBe(201);
    expect(await booksOn(c, a, "2026-01-15")).toBe(40000n);
    expect(await booksOn(c, a, "2026-01-31")).toBe(100000n);
    expect(await balance(c, a)).toBe(100000n);
  });

  it("the adjustment is kept out of income and spending but is in the balance", async () => {
    const c = await household("rec2");
    const a = await account(c, "A", { opening: "0", openingDate: "2026-01-01" });
    await tx(c, a, "2026-03-02", "-2500");
    expect((await reconcile(c, a, "2026-03-10", "1000000")).statusCode).toBe(201);
    expect(await balance(c, a)).toBe(1000000n);
    const d = await dash(c, "2026-03-20");
    expect(d.cashflow[0]?.expenseMinor).toBe("2500");
    expect(d.cashflow[0]?.incomeMinor).toBe("0");
  });

  it.fails("F-L5 reconciling an EARLIER date after a later one must not silently break the later statement figure", async () => {
    const c = await household("rec3");
    const a = await account(c, "A", { opening: "0", openingDate: "2026-01-01" });
    await tx(c, a, "2026-01-10", "10000");
    await tx(c, a, "2026-01-20", "5000");
    expect((await reconcile(c, a, "2026-01-31", "100000")).statusCode).toBe(201); // statement 2: 1,000.00 on 31/01/2026
    expect((await reconcile(c, a, "2026-01-15", "40000")).statusCode).toBe(201); //  statement 1: 400.00 on 15/01/2026, entered later
    expect(await booksOn(c, a, "2026-01-15")).toBe(40000n);
    // the bank vouches for 1,000.00 on 31/01/2026; the books now say 1,300.00 because the first adjustment was added on top
    expect(await booksOn(c, a, "2026-01-31")).toBe(100000n);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe("hardening: kinds whose balance is a valuation, not a register", () => {
  it.fails("F-L6 a transaction posted to a property / vehicle account is refused or counted: it must not be stored and ignored", async () => {
    const c = await household("val1");
    const car = await account(c, "Car", { kind: "vehicle", opening: "64000000" });
    const r = await c.req("POST", "/api/transactions", { accountId: car, postedOn: "2026-03-05", amountMinor: "50000", payee: "x" });
    expect(r.statusCode >= 400 || (await balance(c, car)) === 64050000n).toBe(true);
  });

  it.fails("F-L7 changing a bank account that has history to a valuation kind must not make its transactions vanish from the balance", async () => {
    const c = await household("val2");
    const a = await account(c, "A", { opening: "100000" });
    await tx(c, a, "2026-03-05", "-30000");
    expect(await balance(c, a)).toBe(70000n);
    const r = await c.req("PATCH", `/api/accounts/${a}`, { kind: "other_asset" });
    expect(r.statusCode >= 400 || (await balance(c, a)) === 70000n).toBe(true);
  });
});

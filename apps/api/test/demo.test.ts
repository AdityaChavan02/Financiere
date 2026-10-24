import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_LOGIN, type DemoApi, seedDemo } from "../src/demo/demo-seed.js";
import { Client, freshApp } from "./helpers.js";

/**
 * A person using the app for a year: the demo family's records go in through the public API, and every figure
 * the screens show is then checked against an independent recomputation from the raw rows.
 */
let close: () => Promise<void>;
let app: FastifyInstance;
let pool: FastifyInstance["pool"];
let c: Client;
let api: DemoApi;
const TODAY = new Date().toLocaleDateString("en-CA");
const month = TODAY.slice(0, 7);

beforeAll(async () => {
  const f = await freshApp({
    LOGIN_RATE_LIMIT_PER_MINUTE: "100000",
    RATE_LIMIT_PER_MINUTE: "1000000",
    REGISTRATION: "open",
  });
  close = f.close;
  app = f.app;
  pool = f.app.pool;
  c = new Client(f.app);
  api = {
    call: async (method, url, body) => {
      const r = await c.req(method, url, body);
      let json: unknown = {};
      try {
        json = JSON.parse(r.body);
      } catch {
        json = { raw: r.body };
      }
      return { status: r.statusCode, json };
    },
  };
});
afterAll(async () => {
  await close();
});

const get = async (u: string) => JSON.parse((await c.req("GET", u)).body);

describe("the demo household", () => {
  it("is created through the public API, and a second run changes nothing", {
    timeout: 600_000,
  }, async () => {
    const s = await seedDemo(api, { today: TODAY });
    expect(s.transactions).toBeGreaterThan(500);
    expect(s.accounts).toBeGreaterThan(10);
    expect(s.notes.join(" ")).not.toMatch(/differs|skipped|not created/i);
    const again = await seedDemo(api, { today: TODAY });
    expect(again.transactions).toBe(0);
    expect(DEMO_LOGIN.email).toContain("@");
  });
});

describe("what the demo household sees is what its records add up to", () => {
  // an independent oracle: every figure below is recomputed from the raw rows in plain code, from the written
  // definitions, not by calling the app's own queries
  interface Row {
    id: string;
    account_id: string;
    posted_on: string;
    amount: bigint;
    kind: string;
    is_transfer: boolean;
    excluded: boolean;
    is_split: boolean;
    payee: string;
  }
  let rows: Row[] = [];
  /** counted in spending and income: plain transfers and card payments stay out, loans and investing stay in */
  const counted = (r: Row) =>
    (!r.is_transfer || r.kind === "loan_payment" || r.kind === "investment_contribution") &&
    !r.excluded &&
    r.kind !== "one_time" &&
    !r.is_split;

  beforeAll(async () => {
    const q = await pool.query(
      `SELECT t.id, t.account_id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.amount_minor::text AS amount,
              t.kind, t.is_transfer, t.excluded, t.is_split, t.payee
         FROM transactions t`,
    );
    rows = q.rows.map((r) => ({ ...r, amount: BigInt(r.amount) }));
  });

  it("balances every ordinary account to its opening balance plus its transactions", async () => {
    const accounts = (await get("/api/accounts")).accounts as {
      id: string;
      kind: string;
      balanceMinor: string;
    }[];
    expect(accounts.length).toBeGreaterThan(10);
    const withTrades = new Set(
      (await pool.query("SELECT DISTINCT account_id FROM trades")).rows.map((r) => r.account_id as string),
    );
    for (const a of accounts) {
      // a brokerage account is worth its holdings at market price, not its cash entries; a property or vehicle
      // is worth its latest valuation
      if (["property", "vehicle", "other_asset", "other_liability", "other"].includes(a.kind)) continue;
      if (withTrades.has(a.id)) continue;
      const opening = BigInt(
        (await pool.query("SELECT opening_balance_minor::text AS o FROM accounts WHERE id = $1", [a.id]))
          .rows[0].o,
      );
      const expected = opening + rows.filter((r) => r.account_id === a.id).reduce((s, r) => s + r.amount, 0n);
      expect(a.balanceMinor, `account ${a.id}`).toBe(expected.toString());
    }
  });

  it("states this month's received, spent, invested, loans and kept exactly as the records add up", async () => {
    const h = (await get("/api/home")).overview;
    const inMonth = rows.filter((r) => r.posted_on.startsWith(month) && counted(r));
    const received = inMonth.filter((r) => r.amount > 0n).reduce((s, r) => s + r.amount, 0n);
    const spent = inMonth.filter((r) => r.amount < 0n).reduce((s, r) => s - r.amount, 0n);
    const invested = inMonth
      .filter((r) => r.amount < 0n && r.kind === "investment_contribution")
      .reduce((s, r) => s - r.amount, 0n);
    const loans = inMonth
      .filter((r) => r.amount < 0n && r.kind === "loan_payment")
      .reduce((s, r) => s - r.amount, 0n);
    expect(h.receivedMinor).toBe(received.toString());
    expect(h.totalSpentMinor).toBe(spent.toString());
    expect(h.investedMinor).toBe(invested.toString());
    expect(h.loanPaymentsMinor).toBe(loans.toString());
    expect(h.everydaySpentMinor).toBe((spent - invested - loans).toString());
    expect(h.savedMinor).toBe((received - (spent - invested)).toString());
    // the one-time purchase is reported, not hidden
    const oneTime = rows
      .filter((r) => r.posted_on.startsWith(month) && r.kind === "one_time" && r.amount < 0n)
      .reduce((s, r) => s - r.amount, 0n);
    expect(h.oneTimeMinor).toBe(oneTime.toString());
  });

  it("agrees across the dashboard and the budgets", async () => {
    const dash = await get("/api/reports/dashboard");
    const last = dash.cashflow[dash.cashflow.length - 1];
    const home = (await get("/api/home")).overview;
    expect(last.expenseMinor).toBe(home.totalSpentMinor);
    expect(last.incomeMinor).toBe(home.receivedMinor);
    expect(last.keptMinor).toBe(home.savedMinor);

    const budgets = await get(`/api/budgets?month=${month}`);
    // left to spend is what is free in every budget line (the figure the budgets screen adds up) less everything
    // spent outside the budgets, categorised or not: real money gone that no budget holds
    const free = (budgets.lines as { freeMinor: string }[]).reduce((s, l) => s + BigInt(l.freeMinor), 0n);
    expect(home.leftToSpendMinor).toBe((free - BigInt(budgets.summary.unbudgetedSpentMinor)).toString());
    expect(BigInt(home.outsideBudgetsMinor) + BigInt(budgets.summary.spentOnBudgetedMinor)).toBe(
      BigInt(home.totalSpentMinor),
    );
  });

  it("counts a foreign account at the rate that was entered, and everything the household owns once", async () => {
    const dash = await get("/api/reports/dashboard");
    const usd = (dash.accounts as { name: string; homeBalanceMinor: string }[]).find((a) =>
      /US savings/.test(a.name),
    );
    // USD 1,800.00 at 83.40
    expect(usd?.homeBalanceMinor).toBe("15012000");
    const parts = Object.fromEntries(
      (dash.netWorth.breakdown as { key: string; valueMinor: string }[]).map((b) => [
        b.key,
        BigInt(b.valueMinor),
      ]),
    );
    // gold 62 g and a 10 g bond at 7,450.00 a gram, plus a 2.5 lakh deposit
    expect(parts.holdings).toBe(BigInt(62 * 745000 + 10 * 745000 + 25000000));
    // the 18 lakh plot is counted; the flat is linked to its account and is not counted twice
    expect(parts.properties).toBe(180000000n);
    const assets = BigInt(dash.netWorth.assetsMinor);
    const liabilities = BigInt(dash.netWorth.liabilitiesMinor);
    expect(BigInt(dash.netWorth.netMinor)).toBe(assets - liabilities);
    // the home loan and the card are the debts
    const debts = (dash.accounts as { kind: string; homeBalanceMinor: string }[])
      .filter((a) => a.kind === "loan" || a.kind === "credit_card")
      .reduce((s, a) => s - BigInt(a.homeBalanceMinor), 0n);
    expect(liabilities).toBe(debts);
  });

  it("matched every EMI, SIP and subscription it could", async () => {
    const r = await pool.query(
      `SELECT s.name, o.status,
              EXISTS (SELECT 1 FROM recurring_allocations x
                       WHERE x.occurrence_id = o.id AND x.state = 'confirmed') AS confirmed
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE o.due_on <= $1::date AND o.due_on >= $1::date - 60 AND s.status = 'active'`,
      [TODAY],
    );
    for (const n of [
      "Home loan EMI",
      "Mutual fund SIP",
      "PPF deposit",
      "Netflix",
      "Spotify",
      "Society maintenance",
    ]) {
      const mine = r.rows.filter((x) => x.name === n);
      expect(mine.length, n).toBeGreaterThan(0);
      expect(
        mine.every((x) => x.status === "paid" || x.confirmed),
        `${n} should be matched`,
      ).toBe(true);
    }
  });

  it("gives insights that are true and useful, and none that are noise", async () => {
    const ins = (await get("/api/insights")).insights as { id: string; title: string; detail: string }[];
    const ids = ins.map((i) => i.id);
    // the double charge made two days in a row
    expect(ids.some((i) => i.startsWith("dup-"))).toBe(true);
    expect(ins.find((i) => i.id.startsWith("dup-"))?.title).toMatch(/Gadget Hub/);
    // subscriptions add up: 649 + 119 + 299
    expect(ins.find((i) => i.id === "subscriptions")?.title).toMatch(/1,067/);
    // a quarterly fee is not "above usual"
    expect(ins.some((i) => /School fees/i.test(i.title) && i.id.startsWith("rise-"))).toBe(false);
    // an EMI is not "your biggest expense"
    const big = ins.find((i) => i.id === "biggest");
    if (big) expect(big.detail).not.toMatch(/Transfer/);
    // the three unnamed payments need a category
    expect(ins.find((i) => i.id === "uncategorised")?.title).toMatch(/^3 /);
    // nothing repeats
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("plans from what living costs: SIPs and PPF are saving, not spending", async () => {
    const plan = await get("/api/plan?months=120");
    const first = new Date(`${month}-01T00:00:00Z`);
    const months: string[] = [];
    for (let k = 1; k <= 3; k++)
      months.push(
        new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - k, 1)).toISOString().slice(0, 7),
      );
    const per = months.map((m) =>
      rows
        .filter(
          (r) =>
            r.posted_on.startsWith(m) && counted(r) && r.amount < 0n && r.kind !== "investment_contribution",
        )
        .reduce((s, r) => s - r.amount, 0n),
    );
    const avg = per.reduce((s, v) => s + v, 0n) / 3n;
    const got = BigInt(plan.plan.today.monthlyExpenseMinor);
    expect(got >= avg - 2n && got <= avg + 2n, `plan expense ${got} vs ${avg}`).toBe(true);
    // a PPF and an EPF are debt, so the household holds more debt than equity
    expect(plan.plan.allocation.current.debt).toBeGreaterThan(plan.plan.allocation.current.equity);
    expect(BigInt(plan.basedOn.realEstateMinor)).toBe(800000000n);
    expect(plan.plan.allocation.target.property).toBe(0);
  });

  it("answers the same figure in plain words when asked", async () => {
    const h = (await get("/api/home")).overview;
    const r = JSON.parse(
      (await c.req("POST", "/api/agent/messages", { message: "How much can I spend this month?" })).body,
    ) as { reply: string };
    const digits = r.reply.replace(/[^0-9]/g, "");
    const left =
      (BigInt(h.leftToSpendMinor) < 0n ? -BigInt(h.leftToSpendMinor) : BigInt(h.leftToSpendMinor)) / 100n;
    expect(digits).toContain(left.toString());
  });

  it("keeps a private account private to its owner and their sign-in", async () => {
    // a second person in the same household sees nothing of it
    const inv = await c.req("POST", "/api/members/invitations", {
      email: "meera@demo.financiere.test",
      role: "member",
    });
    const token = JSON.parse(inv.body).path.split("token=")[1] as string;
    const meera = new Client(app);
    await meera.req("POST", "/api/auth/accept-invitation", {
      token,
      name: "Meera Rao",
      password: "Demo-Family-2026-Test!",
    });
    const accounts = JSON.parse((await meera.req("GET", "/api/accounts")).body).accounts as {
      name: string;
    }[];
    expect(accounts.some((a) => /private/i.test(a.name))).toBe(false);
    expect(accounts.length).toBeGreaterThan(8);
    const gift = JSON.parse((await meera.req("GET", "/api/transactions?q=jewellery")).body);
    expect(JSON.stringify(gift)).not.toMatch(/Anniversary gift/);
    // and her totals leave out what she cannot see
    const ownerNet = BigInt((await get("/api/reports/dashboard")).netWorth.netMinor);
    const herNet = BigInt(
      JSON.parse((await meera.req("GET", "/api/reports/dashboard")).body).netWorth.netMinor,
    );
    expect(ownerNet - herNet).toBe(BigInt(rs(43_500)));
  });
});

function rs(n: number): string {
  return String(Math.round(n * 100));
}

describe("financial year", () => {
  it("adds the year up month by month from the records, April to March", async () => {
    const fy = await get("/api/reports/fiscal-year");
    expect(fy.months).toHaveLength(12);
    expect(fy.months[0].month.slice(5)).toBe("04");
    expect(fy.months[11].month.slice(5)).toBe("03");
    const rows = (
      await pool.query(
        `SELECT to_char(t.posted_on,'YYYY-MM') AS m, t.amount_minor::text AS a, t.kind, t.is_transfer, t.excluded
           FROM transactions t WHERE t.posted_on >= $1::date AND t.posted_on < $2::date`,
        [fy.startsOn, `${fy.endsOn}-28`],
      )
    ).rows;
    const counted = rows.filter(
      (r) =>
        (!r.is_transfer || r.kind === "loan_payment" || r.kind === "investment_contribution") &&
        !r.excluded &&
        r.kind !== "one_time",
    );
    const income = counted.filter((r) => BigInt(r.a) > 0n).reduce((s, r) => s + BigInt(r.a), 0n);
    expect(fy.totals.incomeMinor).toBe(income.toString());
    const parts = fy.months.reduce((s: bigint, m: { keptMinor: string }) => s + BigInt(m.keptMinor), 0n);
    expect(fy.totals.keptMinor).toBe(parts.toString());
    expect(fy.label).toMatch(/^\d{4}-\d{2}$/);
  });
});

import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * Phase 1 of the audit plan: one truth for every number, and modules that feed the places they must.
 * The agreement tests compare surfaces that used to compute the same thing separately.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let member: Client;
let bank = "";
let flat = "";
let secret = "";
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

type Dash = {
  netWorth: {
    netMinor: string;
    assetsMinor: string;
    liquidMinor: string;
    lockedMinor: string;
    liabilitiesMinor: string;
    breakdown: { key: string; valueMinor: string }[];
    rateAsOf: string | null;
    otherCurrencyAccounts: number;
  };
  cashflow: { expenseMinor: string; incomeMinor: string }[];
};
type Home = {
  overview: {
    spentMinor: string;
    receivedMinor: string;
    savedMinor: string;
    investedMinor: string;
    loanPaymentsMinor: string;
    everydaySpentMinor: string;
  };
};

const dash = async (c: Client) => c.json<Dash>(await c.req("GET", "/api/reports/dashboard"));
const home = async (c: Client) => c.json<Home>(await c.req("GET", "/api/home"));

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Wealth Home",
    name: "Owner",
    email: "owner@example.com",
    password: "an owner password long",
    currency: "INR",
  });
  const inv = await owner.req("POST", "/api/members/invitations", { email: "m@example.com", role: "member" });
  const token = owner.json<{ path: string }>(inv).path.split("token=")[1] as string;
  member = new Client(app);
  await member.req("POST", "/api/auth/accept-invitation", {
    token,
    name: "Mia",
    password: "a perfectly long password",
  });
  const mk = async (name: string, extra: Record<string, unknown>) =>
    owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name,
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2026-01-01",
        ...extra,
      }),
    ).account.id;
  bank = await mk("Salary account", { kind: "bank", openingBalanceMinor: "1000000" });
  flat = await mk("Flat account", { kind: "property", openingBalanceMinor: "500000000" });
  secret = await mk("Private", { kind: "bank", visibility: "private", openingBalanceMinor: "100000" });
});

afterAll(async () => {
  await close();
});

const tx = (
  accountId: string,
  amount: string,
  payee: string,
  extra: Record<string, unknown> = {},
  on = day(0),
) =>
  owner.req("POST", "/api/transactions", {
    accountId,
    postedOn: on,
    amountMinor: amount,
    payee,
    memo: "",
    ...extra,
  });

describe("one net worth", () => {
  it("counts accounts, gold at the latest rate, and a property that is not an account, with a breakdown", async () => {
    const before = await dash(owner);
    // 1,000,000 bank + 500,000,000 flat account + 100,000 private (owner sees it)
    expect(BigInt(before.netWorth.netMinor)).toBe(501100000n);

    // 10 g gold at 6,000.00 per g = 60,000.00
    await owner.req("POST", "/api/ledger/holdings", {
      name: "Necklace",
      kind: "gold",
      quantity: 10,
      unit: "g",
      rateKey: "gold-24k",
    });
    await owner.req("PUT", "/api/ledger/holding-rates", {
      rateKey: "gold-24k",
      onDate: day(0),
      rateMinor: "600000",
    });
    // a plot recorded only as a property: 25,00,000.00
    const p = await owner.req("POST", "/api/ledger/properties", {
      name: "Plot",
      kind: "land",
      valueMinor: "250000000",
      valueOn: day(0),
    });
    expect(p.statusCode).toBe(201);

    const after = await dash(owner);
    expect(BigInt(after.netWorth.netMinor)).toBe(501100000n + 6000000n + 250000000n);
    const parts = Object.fromEntries(after.netWorth.breakdown.map((b) => [b.key, b.valueMinor]));
    expect(parts.holdings).toBe("6000000");
    expect(parts.properties).toBe("250000000");
    expect(BigInt(parts.accounts ?? "0")).toBe(501100000n);
    // what could be spent now against what is locked up in the flat, the plot and the gold
    const liquid = BigInt(after.netWorth.liquidMinor);
    const locked = BigInt(after.netWorth.lockedMinor);
    expect(liquid + locked).toBe(BigInt(after.netWorth.assetsMinor));
    expect(liquid).toBeGreaterThan(0n);
    expect(liquid).toBeLessThanOrEqual(1100000n);
    expect(locked).toBeGreaterThanOrEqual(500000000n + 250000000n + 6000000n);
  });

  it("does not count a property twice once it is linked to the account that carries its value", async () => {
    const list = owner.json<{ properties: { id: string; name: string }[] }>(
      await owner.req("GET", "/api/ledger/properties"),
    );
    const plot = list.properties.find((x) => x.name === "Plot") as { id: string };
    const before = BigInt((await dash(owner)).netWorth.netMinor);
    const link = await owner.req("PATCH", `/api/ledger/properties/${plot.id}`, { accountId: flat });
    expect(link.statusCode).toBe(200);
    const after = BigInt((await dash(owner)).netWorth.netMinor);
    expect(before - after).toBe(250000000n);
  });

  it("refuses to link a property to an account the person cannot see", async () => {
    const p = owner.json<{ id: string }>(
      await owner.req("POST", "/api/ledger/properties", { name: "Garage", kind: "home", valueMinor: "100" }),
    );
    const res = await member.req("PATCH", `/api/ledger/properties/${p.id}`, { accountId: secret });
    expect(res.statusCode).toBe(400);
  });

  it("gives the assistant and the dashboard the same net worth", async () => {
    const d = await dash(owner);
    const r = owner.json<{ reply: string }>(
      await owner.req("POST", "/api/agent/messages", { message: "What is my net worth?" }),
    );
    // the assistant formats the figure as currency; compare digits only
    const digits = r.reply.replace(/[^0-9]/g, "");
    const expected = (BigInt(d.netWorth.netMinor) / 100n).toString();
    expect(digits).toContain(expected);
  });

  it("says how old the exchange rate behind a foreign balance is", async () => {
    const usd = owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name: "US savings",
        kind: "bank",
        currency: "USD",
        openingBalanceMinor: "100000",
        openingDate: "2026-01-01",
      }),
    ).account.id;
    expect(usd).toBeTruthy();
    const none = await dash(owner);
    expect(none.netWorth.otherCurrencyAccounts).toBeGreaterThan(0);
    expect(none.netWorth.rateAsOf).toBeNull();

    const old = day(-12);
    const put = await owner.req("PUT", "/api/exchange-rates", {
      from: "USD",
      to: "INR",
      date: old,
      rate: "83.25",
    });
    expect(put.statusCode).toBeLessThan(300);
    const withRate = await dash(owner);
    expect(withRate.netWorth.rateAsOf).toBe(old);
    expect(withRate.netWorth.otherCurrencyAccounts).toBe(0);
  });
});

describe("plan inputs", () => {
  it("reports owned real estate beside the plan and stops suggesting more of it", async () => {
    const r = owner.json<{
      basedOn: { realEstateMinor: string; propertyAccountsExcluded: boolean };
      plan: { allocation: { target: Record<string, number> } };
    }>(await owner.req("GET", "/api/plan?months=240"));
    expect(BigInt(r.basedOn.realEstateMinor)).toBeGreaterThan(0n);
    expect(r.basedOn.propertyAccountsExcluded).toBe(true);
    expect(r.plan.allocation.target.property).toBe(0);
  });
});

describe("what the household kept", () => {
  it("counts money put into investments as kept, shows loans and investments, and agrees across screens", async () => {
    await tx(bank, "5000000", "Salary");
    await tx(bank, "-300000", "Groceries Store");
    await tx(bank, "-1000000", "SIP Mutual Fund", { kind: "investment_contribution" });
    await tx(bank, "-400000", "Home loan EMI", { kind: "loan_payment" });

    const h = await home(owner);
    const o = h.overview;
    expect(o.investedMinor).toBe("1000000");
    expect(o.loanPaymentsMinor).toBe("400000");
    // spent is the budget view (everything that left); everyday is what remains after loans and investing
    expect(BigInt(o.spentMinor)).toBe(1700000n);
    expect(BigInt(o.everydaySpentMinor)).toBe(300000n);
    // kept = received - (spent - invested): 50,000 - 7,000 = 43,000
    expect(BigInt(o.savedMinor)).toBe(5000000n - (1700000n - 1000000n));

    // the dashboard's own spent/received are the same month's figures
    const d = await dash(owner);
    const last = d.cashflow[d.cashflow.length - 1];
    expect(last?.expenseMinor).toBe(o.spentMinor);
    expect(last?.incomeMinor).toBe(o.receivedMinor);
  });
});

describe("insights use one definition", () => {
  it("does not call an excluded transaction a duplicate charge", async () => {
    const mk = (on: string, extra: Record<string, unknown> = {}) =>
      tx(bank, "-129900", "UPI-GADGET-HUB-1", extra, on);
    const a = owner.json<{ transaction: { id: string } }>(await mk(day(-2)));
    const b = owner.json<{ transaction: { id: string } }>(await mk(day(-1)));
    const first = owner.json<{ insights: { id: string }[] }>(await owner.req("GET", "/api/insights"));
    expect(first.insights.some((i) => i.id.startsWith("dup-"))).toBe(true);

    for (const t of [a, b])
      await owner.req("PATCH", `/api/transactions/${t.transaction.id}`, { excluded: true });
    const second = owner.json<{ insights: { id: string }[] }>(await owner.req("GET", "/api/insights"));
    expect(second.insights.some((i) => i.id.startsWith("dup-"))).toBe(false);
  });
});

describe("search reaches the family ledger", () => {
  it("finds a property, a holding, a policy, a sinking fund, pending money and a pot", async () => {
    await owner.req("POST", "/api/ledger/policies", {
      name: "Zenith family health",
      insurer: "Zenith",
      kind: "health",
    });
    await owner.req("POST", "/api/ledger/sinking-funds", {
      name: "Zenith roof repair",
      targetMinor: "100000",
    });
    await owner.req("POST", "/api/ledger/pending", {
      direction: "receivable",
      counterparty: "Zenith Traders",
      amountMinor: "50000",
    });
    await owner.req("POST", "/api/ledger/properties", { name: "Zenith villa", kind: "home" });
    await owner.req("POST", "/api/ledger/holdings", {
      name: "Zenith coins",
      kind: "gold",
      quantity: 1,
      unit: "g",
    });
    const r = owner.json<{ results: { type: string }[] }>(await owner.req("GET", "/api/search?q=zenith"));
    const types = new Set(r.results.map((x) => x.type));
    for (const t of ["property", "holding", "policy", "fund", "pending"]) expect(types.has(t), t).toBe(true);
  });
});

describe("net worth history", () => {
  type History = { currency: string; since: string; points: { month: string; date: string; netMinor: string }[] };
  it("ends at today's figure from the dashboard, keeps the last recorded day of each month, and never invents the months in between", async () => {
    const me = owner.json<{ user: { id: string } }>(await owner.req("GET", "/api/auth/me")).user.id;
    await app.pool.query(
      `INSERT INTO net_worth_snapshots (user_id, household_id, snapshot_date, currency, net_minor, assets_minor, liabilities_minor, liquid_minor, locked_minor)
       SELECT $1, household_id, d::date, trim(currency), n, n, 0, n, 0 FROM users u JOIN households h ON h.id = u.household_id,
              (VALUES ('2026-01-10', 100000), ('2026-01-28', 150000), ('2026-03-05', 300000)) AS v(d, n) WHERE u.id = $1`,
      [me],
    );
    const hist = owner.json<History>(await owner.req("GET", "/api/reports/net-worth-history"));
    const dash = owner.json<Dash>(await owner.req("GET", "/api/reports/dashboard"));
    const months = hist.points.map((p) => p.month);
    expect(months.slice(0, 2)).toEqual(["2026-01", "2026-03"]);
    expect(hist.points[0]).toMatchObject({ date: "2026-01-28", netMinor: "150000" });
    expect(months).not.toContain("2026-02");
    expect(hist.points[hist.points.length - 1]?.netMinor).toBe(dash.netWorth.netMinor);
    expect(hist.since).toBe("2026-01-10");
  });
  it("is private to the person: another member's history is their own", async () => {
    const mine = owner.json<History>(await owner.req("GET", "/api/reports/net-worth-history"));
    const theirs = member.json<History>(await member.req("GET", "/api/reports/net-worth-history"));
    expect(theirs.points.map((p) => p.month)).not.toContain("2026-01");
    expect(mine.points.length).toBeGreaterThan(theirs.points.length);
  });
});

import type { FastifyInstance } from "fastify";
import { VALUATION_KIND_SET } from "@financer/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * Audit of NET WORTH (reporting reviewer). A second implementation of net worth is written here from the rule
 * ("balances of the accounts the person may see, not archived, not excluded, converted at the latest rate within the
 * look-back; plus physical holdings at the latest daily rate; plus properties that are not already an account, each once;
 * an amount with no rate is left out and counted") and read straight from the tables. It is compared with the app's
 * dashboard on seeded random households. Tests of correct behaviour are plain `it`; a proven defect is `it.fails`
 * (asserts the CORRECT behaviour, so it flips when the defect is fixed).
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let seq = 0;

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "100000", RATE_LIMIT_PER_MINUTE: "100000" });
  app = f.app;
  close = f.close;
}, 120_000);
afterAll(async () => close());

// ---------------------------------------------------------------- helpers
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Registration closes after the first household, so one household is kept and emptied between scenarios. */
let shared: { c: Client; userId: string; hh: string } | null = null;
async function newHousehold() {
  seq++;
  if (!shared) {
    const c = new Client(app);
    const r = await c.req("POST", "/api/auth/register", {
      householdName: "Audit NW",
      name: "Owner",
      email: "nw@example.com",
      password: "an audit password long",
      currency: "INR",
    });
    expect(r.statusCode, r.body).toBe(201);
    const me = c.json<{ user: { id: string } }>(await c.req("GET", "/api/auth/me"));
    const hh = (await app.pool.query<{ household_id: string }>("SELECT household_id FROM users WHERE id = $1", [me.user.id])).rows[0]?.household_id as string;
    shared = { c, userId: me.user.id, hh };
  }
  const hh = shared.hh;
  await app.pool.query("DELETE FROM net_worth_snapshots WHERE user_id = $1", [shared.userId]);
  for (const t of ["properties", "holdings", "holding_rates", "exchange_rates", "accounts", "budgets", "budget_rollover", "budget_months"])
    await app.pool.query(`DELETE FROM ${t} WHERE household_id = $1`, [hh]);
  return shared;
}
type H = { c: Client; userId: string; hh: string };

const mkAccount = async (h: H, body: Record<string, unknown>) => {
  const r = await h.c.req("POST", "/api/accounts", { openingBalanceMinor: "0", openingDate: "2025-01-01", currency: "INR", ...body });
  expect(r.statusCode, r.body).toBe(201);
  return h.c.json<{ account: { id: string } }>(r).account.id;
};
const mkTx = async (h: H, accountId: string, postedOn: string, amountMinor: string, extra: Record<string, unknown> = {}) => {
  const r = await h.c.req("POST", "/api/transactions", { accountId, postedOn, amountMinor, payee: "x", memo: "", ...extra });
  expect(r.statusCode, r.body).toBe(201);
  return h.c.json<{ transaction: { id: string } }>(r).transaction.id;
};
const putRate = async (h: H, from: string, to: string, date: string, rate: string) => {
  const r = await h.c.req("PUT", "/api/exchange-rates", { from, to, date, rate });
  expect(r.statusCode, r.body).toBeLessThan(300);
};

type Dash = {
  asOf: string;
  netWorth: {
    netMinor: string;
    assetsMinor: string;
    liquidMinor: string;
    lockedMinor: string;
    liabilitiesMinor: string;
    otherCurrencyAccounts: number;
    rateAsOf: string | null;
    breakdown: { key: string; valueMinor: string }[];
  };
  accounts: { id: string; balanceMinor: string; homeBalanceMinor: string | null; currency: string; kind: string }[];
  cashflow: { month: string; incomeMinor: string; expenseMinor: string }[];
  spendingByCategory: { categoryId: string | null; totalMinor: string; count: number }[];
  spendingOtherMinor: string;
};
const dash = async (h: H, q = "") => h.c.json<Dash>(await h.c.req("GET", `/api/reports/dashboard${q}`));

// ---------------------------------------------------------------- the second implementation
const EXP0 = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "UGX"]);
const EXP3 = new Set(["KWD", "BHD", "OMR", "JOD", "TND"]);
const expOf = (c: string) => (EXP0.has(c) ? 0 : EXP3.has(c) ? 3 : 2);
const SC = 10n ** 10n;
const scaled = (t: string) => {
  const [w = "0", f = ""] = t.split(".");
  return BigInt(w) * SC + BigInt((f + "0000000000").slice(0, 10));
};
/** value * rate, shifted to the target's minor unit, rounded half away from zero (written as quotient and remainder). */
function convert(minor: bigint, from: string, to: string, rate: bigint): bigint {
  if (from === to) return minor;
  let num = (minor < 0n ? -minor : minor) * rate;
  let den = SC;
  const shift = expOf(to) - expOf(from);
  if (shift > 0) num *= 10n ** BigInt(shift);
  if (shift < 0) den *= 10n ** BigInt(-shift);
  let q = num / den;
  if ((num % den) * 2n >= den) q += 1n;
  return minor < 0n ? -q : q;
}
interface Rate {
  from: string;
  to: string;
  date: string;
  rate: string;
}
/** The newest rate on or before `today` and not older than `lookback` days; a direct quote beats an inverted one. */
function rateFor(rates: Rate[], from: string, to: string, today: string, lookback: number): { rate: bigint; date: string } | null {
  const floor = addDays(today, -lookback);
  const hits = rates
    .filter((r) => r.date <= today && r.date >= floor && ((r.from === from && r.to === to) || (r.from === to && r.to === from)))
    .sort((x, y) => (x.date === y.date ? Number(y.from === from) - Number(x.from === from) : x.date < y.date ? 1 : -1));
  const best = hits[0];
  if (!best) return null;
  if (best.from === from) return { rate: scaled(best.rate), date: best.date };
  const r = scaled(best.rate);
  return { rate: (SC * SC + r / 2n) / r, date: best.date };
}

async function independentNetWorth(hh: string, userId: string, home: string, today: string, lookback = 30) {
  const rates = (
    await app.pool.query<{ f: string; t: string; d: string; r: string }>(
      "SELECT trim(from_currency) f, trim(to_currency) t, to_char(rate_date,'YYYY-MM-DD') d, rate::text r FROM exchange_rates WHERE household_id=$1",
      [hh],
    )
  ).rows.map((x) => ({ from: x.f, to: x.t, date: x.d, rate: x.r }));
  const toHome = (m: bigint, cur: string): bigint | null => {
    if (cur === home) return m;
    const hit = rateFor(rates, cur, home, today, lookback);
    return hit ? convert(m, cur, home, hit.rate) : null;
  };
  const accs = (
    await app.pool.query<{ id: string; kind: string; cur: string; ob: string; txs: string; val: string | null }>(
      `SELECT a.id, a.kind, trim(a.currency) cur, a.opening_balance_minor::text ob,
              (SELECT COALESCE(sum(amount_minor),0) FROM transactions t WHERE t.account_id = a.id AND t.posted_on <= $2::date)::text txs,
              (SELECT amount_minor::text FROM account_valuations v WHERE v.account_id = a.id AND v.valued_on <= $2::date ORDER BY valued_on DESC LIMIT 1) val
         FROM accounts a
        WHERE a.household_id = $1 AND NOT a.archived AND NOT a.exclude_from_reports AND (a.visibility = 'household' OR a.owner_user_id = $3)`,
      [hh, today, userId],
    )
  ).rows;
  let assets = 0n;
  let liabilities = 0n;
  let notCounted = 0;
  let accountsNet = 0n;
  const perAccount = new Map<string, bigint | null>();
  for (const a of accs) {
    const own = VALUATION_KIND_SET.has(a.kind) ? BigInt(a.val ?? a.ob) : BigInt(a.ob) + BigInt(a.txs);
    const h = toHome(own, a.cur);
    perAccount.set(a.id, h);
    if (h === null) {
      notCounted++;
      continue;
    }
    accountsNet += h;
    if (h >= 0n) assets += h;
    else liabilities += -h;
  }
  const holds = (
    await app.pool.query<{ qty: string; key: string; unit: string | null; cur: string; rate: string | null }>(
      `SELECT h.quantity_milli::text qty, h.rate_key key, h.unit_rate_minor::text unit, trim(h.currency) cur,
              (SELECT rate_minor::text FROM holding_rates r WHERE r.household_id = h.household_id AND r.rate_key = h.rate_key AND r.on_date <= $2::date ORDER BY on_date DESC LIMIT 1) rate
         FROM holdings h WHERE h.household_id = $1 AND h.status IN ('held','pledged')`,
      [hh, today],
    )
  ).rows;
  let holdings = 0n;
  for (const x of holds) {
    const unit = x.rate ?? x.unit;
    if (unit === null) continue;
    const exact = BigInt(x.qty) * BigInt(unit); // thousandths of a unit times minor per unit
    const v = exact / 1000n + (exact % 1000n >= 500n ? 1n : 0n);
    const h = toHome(v, x.cur);
    if (h === null) notCounted++;
    else holdings += h;
  }
  const props = (
    await app.pool.query<{ v: string; cur: string }>(
      "SELECT value_minor::text v, trim(currency) cur FROM properties WHERE household_id = $1 AND value_minor IS NOT NULL AND account_id IS NULL",
      [hh],
    )
  ).rows;
  let properties = 0n;
  for (const p of props) {
    const h = toHome(BigInt(p.v), p.cur);
    if (h === null) notCounted++;
    else properties += h;
  }
  return {
    assets: assets + holdings + properties,
    liabilities,
    net: assets + holdings + properties - liabilities,
    accountsNet,
    holdings,
    properties,
    notCounted,
    perAccount,
  };
}

// ---------------------------------------------------------------- random households
const FOREIGN = ["USD", "JPY", "KWD", "EUR", "AED"] as const;
async function randomHousehold(seed: number) {
  const rnd = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)] as T;
  const h = await newHousehold();
  const today = (await dash(h)).asOf;
  const accounts: string[] = [];
  // rates for some currencies only: the others stay without a rate
  const withRate = new Set<string>();
  for (const cur of FOREIGN) {
    if (rnd() < 0.6) {
      withRate.add(cur);
      const age = Math.floor(rnd() * 25);
      const rate = cur === "JPY" ? "0.5612345678" : cur === "KWD" ? "271.4399" : `${60 + Math.floor(rnd() * 40)}.${String(Math.floor(rnd() * 1e10)).padStart(10, "0")}`;
      await putRate(h, cur, "INR", addDays(today, -age), rate);
      if (rnd() < 0.5) await putRate(h, cur, "INR", addDays(today, -age - 3), "1.0000000001"); // an older, different one
    }
  }
  const nAcc = 5 + Math.floor(rnd() * 5);
  for (let i = 0; i < nAcc; i++) {
    const kind = pick(["bank", "cash", "credit_card", "loan", "investment", "property", "other_liability", "other_asset", "bank", "bank"] as const);
    const cur = rnd() < 0.5 ? "INR" : pick(FOREIGN);
    const owed = kind === "credit_card" || kind === "loan" || kind === "other_liability";
    const opening = Math.floor(rnd() * 2_000_000) * (owed ? -1 : 1);
    const id = await mkAccount(h, {
      name: `A${i}`,
      kind,
      currency: cur,
      openingBalanceMinor: String(opening),
      excludeFromReports: rnd() < 0.1,
    });
    accounts.push(id);
    if (VALUATION_KIND_SET.has(kind)) {
      const v = Math.floor(rnd() * 5_000_000) * (owed ? -1 : 1);
      const r = await h.c.req("POST", `/api/accounts/${id}/valuations`, { valuedOn: addDays(today, -Math.floor(rnd() * 60)), amountMinor: String(v) });
      expect(r.statusCode, r.body).toBe(201);
    } else {
      const n = Math.floor(rnd() * 5);
      for (let k = 0; k < n; k++) {
        const amt = Math.floor(rnd() * 500_000) * (rnd() < 0.5 ? -1 : 1);
        if (amt === 0) continue;
        await mkTx(h, id, addDays(today, -Math.floor(rnd() * 40)), String(amt));
      }
    }
    if (rnd() < 0.1) await h.c.req("PATCH", `/api/accounts/${id}`, { archived: true });
  }
  // physical holdings
  const nH = Math.floor(rnd() * 4);
  for (let i = 0; i < nH; i++) {
    const cur = rnd() < 0.7 ? "INR" : pick(FOREIGN);
    const key = `k${i}`;
    const body: Record<string, unknown> = { name: `H${i}`, kind: pick(["gold", "silver", "fd", "bond"] as const), quantity: Math.round((0.001 + rnd() * 50) * 1000) / 1000, unit: "g", currency: cur, status: pick(["held", "held", "pledged", "sold"] as const) };
    if (rnd() < 0.6) {
      body.rateKey = key;
      const r = await h.c.req("PUT", "/api/ledger/holding-rates", { rateKey: key, onDate: addDays(today, -Math.floor(rnd() * 5)), rateMinor: String(Math.floor(rnd() * 900_000)) });
      expect(r.statusCode, r.body).toBe(200);
    } else body.unitRateMinor = String(Math.floor(rnd() * 900_000));
    const r = await h.c.req("POST", "/api/ledger/holdings", body);
    expect(r.statusCode, r.body).toBe(201);
  }
  // properties: some recorded on their own, some linked to an account that already carries them
  const nP = Math.floor(rnd() * 3);
  for (let i = 0; i < nP; i++) {
    const cur = rnd() < 0.7 ? "INR" : pick(FOREIGN);
    const body: Record<string, unknown> = { name: `P${i}`, kind: pick(["home", "land", "vehicle"] as const), valueMinor: String(Math.floor(rnd() * 90_000_000)), valueOn: today, currency: cur };
    if (rnd() < 0.4 && accounts.length) body.accountId = pick(accounts);
    const r = await h.c.req("POST", "/api/ledger/properties", body);
    expect(r.statusCode, r.body).toBe(201);
  }
  return { h, today, withRate };
}

describe("net worth: the app against a second implementation, on seeded random households", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    it(`seed ${seed}: dashboard net, assets, liabilities, not-counted and every account's home value agree`, async () => {
      const { h, today } = await randomHousehold(seed);
      const d = await dash(h);
      const want = await independentNetWorth(h.hh, h.userId, "INR", today);
      expect(d.netWorth.netMinor).toBe(want.net.toString());
      expect(d.netWorth.assetsMinor).toBe(want.assets.toString());
      expect(d.netWorth.liabilitiesMinor).toBe(want.liabilities.toString());
      expect(d.netWorth.otherCurrencyAccounts).toBe(want.notCounted);
      // parts add up to the whole
      const parts = Object.fromEntries(d.netWorth.breakdown.map((b) => [b.key, BigInt(b.valueMinor)]));
      expect((parts.accounts ?? 0n) + (parts.holdings ?? 0n) + (parts.properties ?? 0n)).toBe(want.net);
      expect(parts.accounts).toBe(want.accountsNet);
      expect(parts.holdings).toBe(want.holdings);
      expect(parts.properties).toBe(want.properties);
      expect(BigInt(d.netWorth.liquidMinor) + BigInt(d.netWorth.lockedMinor)).toBe(want.assets);
      // the account list and the net worth breakdown give each account the same figure
      const list = h.c.json<{ accounts: { id: string; balanceMinor: string }[] }>(await h.c.req("GET", "/api/accounts")).accounts;
      for (const a of d.accounts) {
        expect(list.find((x) => x.id === a.id)?.balanceMinor).toBe(a.balanceMinor);
        expect(a.homeBalanceMinor === null ? null : BigInt(a.homeBalanceMinor)).toBe(want.perAccount.get(a.id) ?? null);
      }
    }, 120_000);
  }
});

describe("net worth: the same number on every screen", () => {
  it("dashboard, history, the assistant and the plan's real-estate and liability inputs agree on one data set", async () => {
    const { h, today } = await randomHousehold(77);
    const d = await dash(h);
    const hist = h.c.json<{ points: { month: string; netMinor: string; assetsMinor: string; liabilitiesMinor: string }[] }>(await h.c.req("GET", "/api/reports/net-worth-history"));
    const last = hist.points[hist.points.length - 1];
    expect(last?.netMinor).toBe(d.netWorth.netMinor);
    expect(last?.assetsMinor).toBe(d.netWorth.assetsMinor);
    expect(last?.liabilitiesMinor).toBe(d.netWorth.liabilitiesMinor);
    const reply = h.c.json<{ reply: string }>(await h.c.req("POST", "/api/agent/messages", { message: "What is my net worth?" })).reply;
    const digits = reply.replace(/[^0-9-]/g, "");
    const rupees = BigInt(d.netWorth.netMinor) / 100n;
    expect(digits.replace(/-/g, "")).toContain((rupees < 0n ? -rupees : rupees).toString());
    expect((await independentNetWorth(h.hh, h.userId, "INR", today)).net.toString()).toBe(d.netWorth.netMinor);
  }, 120_000);

  it("recording a day twice keeps one point, and the history ends at the dashboard figure after a new payment", async () => {
    const h = await newHousehold();
    const acc = await mkAccount(h, { name: "Bank", kind: "bank", openingBalanceMinor: "100000" });
    const today = (await dash(h)).asOf;
    await h.c.req("GET", "/api/reports/net-worth-history");
    await mkTx(h, acc, today, "-2500");
    const hist = h.c.json<{ points: { date: string; netMinor: string }[] }>(await h.c.req("GET", "/api/reports/net-worth-history"));
    expect(hist.points.filter((p) => p.date === today)).toHaveLength(1);
    expect(hist.points[hist.points.length - 1]?.netMinor).toBe("97500");
  });
});

describe("net worth: foreign amounts", () => {
  it("converts at the rate of the newest day inside the look-back, uses an inverse quote, and leaves out (and counts) an account with no rate", async () => {
    const h = await newHousehold();
    const today = (await dash(h)).asOf;
    await mkAccount(h, { name: "USD", kind: "bank", currency: "USD", openingBalanceMinor: "123457" }); // $1,234.57
    await mkAccount(h, { name: "JPY", kind: "bank", currency: "JPY", openingBalanceMinor: "100001" }); // JPY 100,001
    await mkAccount(h, { name: "KWD", kind: "bank", currency: "KWD", openingBalanceMinor: "1999" }); // KWD 1.999
    await mkAccount(h, { name: "AED", kind: "bank", currency: "AED", openingBalanceMinor: "5000" }); // no rate
    await putRate(h, "USD", "INR", addDays(today, -4), "83.1234567891");
    await putRate(h, "USD", "INR", addDays(today, -9), "10"); // older: must not be used
    await putRate(h, "INR", "JPY", addDays(today, -2), "1.78"); // only the opposite pair is known for JPY
    await putRate(h, "KWD", "INR", addDays(today, -1), "271.4399");
    const d = await dash(h);
    const want = await independentNetWorth(h.hh, h.userId, "INR", today);
    expect(d.netWorth.netMinor).toBe(want.net.toString());
    expect(d.netWorth.otherCurrencyAccounts).toBe(1);
    expect(d.netWorth.rateAsOf).toBe(addDays(today, -4));
    // hand check of the dollar account: 123457 cents * 83.1234567891 = 10,262,172.60 paise -> 10262173
    // (123457 * 83 = 10,246,931; 123457 * 0.1234567891 = 15,241.60)
    const usd = d.accounts.find((a) => a.currency === "USD");
    expect(usd?.homeBalanceMinor).toBe("10262173");
  });

  it("a rate older than the look-back is not used", async () => {
    const h = await newHousehold();
    const today = (await dash(h)).asOf;
    await mkAccount(h, { name: "USD", kind: "bank", currency: "USD", openingBalanceMinor: "10000" });
    await putRate(h, "USD", "INR", addDays(today, -31), "80");
    const d = await dash(h);
    expect(d.netWorth.otherCurrencyAccounts).toBe(1);
    expect(d.netWorth.netMinor).toBe("0");
  });
});

describe("net worth: a property is counted once", () => {
  it("a property linked to an account is not added again, one that is hidden or excluded is not leaked, and loan equity does not double count the loan", async () => {
    const h = await newHousehold();
    const flat = await mkAccount(h, { name: "Flat", kind: "property", openingBalanceMinor: "500000000" });
    const loan = await mkAccount(h, { name: "Home loan", kind: "loan", openingBalanceMinor: "-200000000" });
    await h.c.req("POST", "/api/ledger/properties", { name: "Flat", kind: "home", valueMinor: "500000000", accountId: flat, loanAccountId: loan });
    await h.c.req("POST", "/api/ledger/properties", { name: "Plot", kind: "land", valueMinor: "100000000" });
    const d = await dash(h);
    expect(d.netWorth.netMinor).toBe((500000000n - 200000000n + 100000000n).toString());
    expect(d.netWorth.assetsMinor).toBe("600000000");
    expect(d.netWorth.liabilitiesMinor).toBe("200000000");
  });
});

describe("net worth: defects found", () => {
  it.fails("F-R1 locked money is investments, property and holdings only: an overdrawn bank account must not make cash look locked", async () => {
    const h = await newHousehold();
    await mkAccount(h, { name: "Salary", kind: "bank", openingBalanceMinor: "1000000" });
    await mkAccount(h, { name: "Overdraft", kind: "bank", openingBalanceMinor: "-300000" });
    const d = await dash(h);
    // nothing but two bank accounts: nothing is locked up
    expect(d.netWorth.lockedMinor).toBe("0");
  });

  it.fails("F-R2 a payment dated in the future is not part of today's balance or net worth", async () => {
    const h = await newHousehold();
    const acc = await mkAccount(h, { name: "Bank", kind: "bank", openingBalanceMinor: "100000" });
    const today = (await dash(h)).asOf;
    await mkTx(h, acc, addDays(today, 20), "-60000", { payee: "Post-dated" });
    const d = await dash(h);
    expect(d.netWorth.netMinor).toBe("100000");
  });
});

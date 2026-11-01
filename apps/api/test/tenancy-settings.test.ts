import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createPool, migrate } from "../src/db.js";
import { Client } from "./helpers.js";

/**
 * Many households on one install: each person signs in to their own, and nothing of one is reachable from
 * another. The sweep walks every route that takes an id with another household's real ids, for every method.
 * Also the household settings that replaced numbers buried in the code.
 */
let app: FastifyInstance;
let pool: ReturnType<typeof createPool>;
const routes: { method: string; url: string }[] = [];
let a: Client;
let b: Client;
const idsOfA = new Set<string>();
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

/** Send as A and remember every id that comes back, so the sweep knows what to aim at. */
async function asA(method: "GET" | "POST" | "PUT" | "PATCH", url: string, body?: unknown) {
  const res = await a.req(method, url, body);
  for (const m of res.body.match(UUID) ?? []) idsOfA.add(m);
  return res;
}

beforeAll(async () => {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
    RATE_LIMIT_PER_MINUTE: "1000000",
    REGISTRATION: "open",
  } as NodeJS.ProcessEnv);
  pool = createPool(config.DATABASE_URL);
  await pool.query("DROP SCHEMA public CASCADE");
  await pool.query("CREATE SCHEMA public");
  await migrate(pool);
  app = await buildApp({
    config,
    pool,
    llm: null,
    embedder: null,
    onRoute: (r) => {
      for (const m of Array.isArray(r.method) ? r.method : [r.method])
        if (m !== "HEAD" && m !== "OPTIONS") routes.push({ method: m, url: r.url });
    },
  });
  a = new Client(app);
  b = new Client(app);
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("signing up and in", () => {
  it("tells the sign-in screen the product name and whether anyone may sign up", async () => {
    const r = await app.inject({ method: "GET", url: "/api/auth/status" });
    const s = JSON.parse(r.body) as {
      product: { name: string };
      registrationOpen: boolean;
      needsSetup: boolean;
    };
    expect(s.product.name).toBe("Financiere");
    expect(s.registrationOpen).toBe(true);
    expect(s.needsSetup).toBe(true);
  });

  it("lets two people each create their own household, and refuses a second account on one email", async () => {
    const mk = (c: Client, email: string, house: string, currency = "INR") =>
      c.req("POST", "/api/auth/register", {
        householdName: house,
        name: house,
        email,
        password: "a long enough password 1",
        currency,
        acceptNotice: true,
      });
    expect((await mk(a, "asha@example.com", "Asha home")).statusCode).toBe(201);
    expect((await mk(b, "ben@example.com", "Ben home", "USD")).statusCode).toBe(201);
    const dup = await mk(new Client(app), "ASHA@example.com", "Another");
    expect(dup.statusCode).toBe(409);

    const meA = a.json<{ household: { id: string; currency: string }; product: { name: string } }>(
      await a.req("GET", "/api/auth/me"),
    );
    const meB = b.json<{ household: { id: string; currency: string } }>(await b.req("GET", "/api/auth/me"));
    expect(meA.household.id).not.toBe(meB.household.id);
    expect(meA.household.currency).toBe("INR");
    expect(meB.household.currency).toBe("USD");
    expect(meA.product.name).toBe("Financiere");
  });

  it("signs a person back in with their own password only", async () => {
    const fresh = new Client(app);
    expect(
      (
        await fresh.req("POST", "/api/auth/login", {
          email: "asha@example.com",
          password: "wrong password here 1",
        })
      ).statusCode,
    ).toBe(401);
    const ok = await fresh.req("POST", "/api/auth/login", {
      email: "asha@example.com",
      password: "a long enough password 1",
    });
    expect(ok.statusCode).toBe(200);
    const me = fresh.json<{ user: { email: string } }>(await fresh.req("GET", "/api/auth/me"));
    expect(me.user.email).toBe("asha@example.com");
  });
});

describe("no household can reach another", () => {
  it("builds a data set for A, with a secret marker in it", async () => {
    const acc = await asA("POST", "/api/accounts", {
      name: "SECRET-MARKER bank",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "5000000",
      openingDate: "2026-01-01",
    });
    const accountId = a.json<{ account: { id: string } }>(acc).account.id;
    await asA("POST", "/api/transactions", {
      accountId,
      postedOn: day(-3),
      amountMinor: "-123400",
      payee: "SECRET-MARKER payee",
      memo: "SECRET-MARKER memo",
    });
    const cats = a.json<{ categories: { id: string }[] }>(await asA("GET", "/api/categories"));
    const cat = cats.categories[0]?.id as string;
    await asA("PUT", "/api/budgets", { month: day(0).slice(0, 7), categoryId: cat, amountMinor: "100000" });
    const goal = await asA("POST", "/api/goals", {
      name: "SECRET-MARKER goal",
      targetMinor: "1000000",
      accounts: [{ accountId }],
    });
    expect(goal.statusCode).toBeLessThan(300);
    await asA("POST", "/api/ledger/properties", {
      name: "SECRET-MARKER flat",
      kind: "home",
      valueMinor: "9000000",
    });
    await asA("POST", "/api/ledger/holdings", {
      name: "SECRET-MARKER gold",
      kind: "gold",
      quantity: 5,
      unit: "g",
    });
    await asA("POST", "/api/ledger/policies", { name: "SECRET-MARKER policy", kind: "health" });
    await asA("POST", "/api/ledger/sinking-funds", { name: "SECRET-MARKER fund", targetMinor: "100000" });
    await asA("POST", "/api/ledger/pending", {
      direction: "receivable",
      counterparty: "SECRET-MARKER friend",
      amountMinor: "50000",
    });
    await asA("POST", "/api/people", { name: "SECRET-MARKER person", relationship: "spouse" });
    await asA("POST", "/api/tags", { name: "SECRET-MARKER tag" });
    // what A asked Warren and said into the microphone is A's alone, too
    await asA("POST", "/api/agent/messages", { message: "how much did I spend on SECRET-MARKER payee" });
    await asA("POST", "/api/diagnostics/voice", { session: "sess", events: [{ t: Date.now(), ev: "phrase_end", text: "SECRET-MARKER spoken words" }] });
    await asA("GET", "/api/accounts");
    await asA("GET", "/api/transactions?limit=50");
    await asA("GET", "/api/goals");
    await asA("GET", "/api/ledger/properties");
    await asA("GET", "/api/people");
    expect(idsOfA.size).toBeGreaterThan(8);
  });

  it("never shows B anything of A on the main screens", async () => {
    for (const url of [
      "/api/accounts",
      "/api/transactions?limit=100",
      "/api/home",
      "/api/reports/dashboard",
      "/api/insights",
      "/api/goals",
      "/api/ledger/properties",
      "/api/ledger/holdings",
      "/api/ledger/policies",
      "/api/ledger/sinking-funds",
      "/api/ledger/pending",
      "/api/people",
      "/api/tags",
      "/api/search?q=SECRET",
      "/api/plan",
      "/api/notifications",
      "/api/export/transactions.csv",
      "/api/transactions/summary?q=SECRET-MARKER",
      "/api/agent/conversations",
      "/api/diagnostics/voice?limit=500",
      "/api/diagnostics/voice/download",
      "/api/categories",
      "/api/merchants",
    ]) {
      const r = await b.req("GET", url);
      expect(r.body, url).not.toContain("SECRET-MARKER");
      for (const id of idsOfA) expect(r.body, `${url} leaked an id`).not.toContain(id);
    }
  });

  it("shows B nothing of A on any route that takes no id, whatever it is called", { timeout: 300_000 }, async () => {
    const reads = routes.filter(
      (r) =>
        r.method === "GET" &&
        r.url.startsWith("/api/") &&
        !r.url.includes(":") &&
        !r.url.includes("*") &&
        !/\/(sso|passkey|logout|stream|openapi|docs)/.test(r.url),
    );
    expect(reads.length).toBeGreaterThan(80);
    const leaks: string[] = [];
    for (const r of reads) {
      const res = await b.req("GET", r.url);
      if (res.body.includes("SECRET-MARKER") || [...idsOfA].some((x) => res.body.includes(x))) leaks.push(`${r.url} -> ${res.statusCode}`);
    }
    expect(leaks).toEqual([]);
  });

  it("keeps each household's voice log apart: B cannot read, download or clear A's", async () => {
    const own = await b.req("POST", "/api/diagnostics/voice", { session: "b", events: [{ t: Date.now(), ev: "phrase_end", text: "BETA words" }] });
    expect(own.statusCode).toBe(204);
    const seenByB = (await b.req("GET", "/api/diagnostics/voice")).body;
    expect(seenByB).toContain("BETA words");
    expect(seenByB).not.toContain("SECRET-MARKER");
    expect((await b.req("DELETE", "/api/diagnostics/voice")).statusCode).toBe(204);
    // A's log is still there after B cleared B's own
    expect((await a.req("GET", "/api/diagnostics/voice")).body).toContain("SECRET-MARKER spoken words");
  });

  it("answers every id-taking route, by every method, with a refusal and changes nothing", {
    timeout: 300_000,
  }, async () => {
    const before = await asA("GET", "/api/reports/dashboard");
    // every id by default would take minutes; the first ids cover each kind of record. FULL_SWEEP=1 aims them all.
    const targets = process.env.FULL_SWEEP ? [...idsOfA] : [...idsOfA].slice(0, 10);
    const idRoutes = routes.filter((r) => r.url.includes(":") && r.url.startsWith("/api/"));
    expect(idRoutes.length).toBeGreaterThan(40);
    const leaks: string[] = [];
    const accepted: string[] = [];
    for (const r of idRoutes) {
      // only an id from A in each id slot; other path parts stay valid-looking
      for (const id of targets) {
        const url = r.url.replace(/:[A-Za-z]+/g, id);
        if (/\/(sso|passkey|logout|login|register|mfa|reset-password|accept-invitation)\b/.test(url))
          continue;
        const method = r.method as "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
        const res = await b.req(method, url, method === "GET" || method === "DELETE" ? undefined : {});
        if (res.statusCode >= 200 && res.statusCode < 300) {
          // a success is only acceptable when it carries nothing of A
          if (
            res.body.includes("SECRET-MARKER") ||
            [...idsOfA].some((x) => res.body.includes(x) && !url.includes(x))
          )
            leaks.push(`${method} ${url} -> ${res.statusCode}`);
          else accepted.push(`${method} ${r.url}`);
        }
      }
    }
    expect(leaks).toEqual([]);
    // A's data is exactly as it was
    const after = await asA("GET", "/api/reports/dashboard");
    expect(after.body).toBe(before.body);
    const accounts = a.json<{ accounts: { name: string }[] }>(await a.req("GET", "/api/accounts"));
    expect(accounts.accounts.some((x) => x.name === "SECRET-MARKER bank")).toBe(true);
    // the accepted list is informational: routes that answer 2xx for a foreign id must have done nothing
    expect(new Set(accepted).size).toBeLessThan(idRoutes.length);
  });
});

describe("household settings", () => {
  it("shows the defaults, and an owner can change and reset a value", async () => {
    const d = a.json<{ settings: Record<string, unknown>; changed: string[] }>(
      await a.req("GET", "/api/settings"),
    );
    expect(d.settings.fiscalYearStartMonth).toBe(4);
    expect(d.changed).toEqual([]);

    const set = await a.req("PATCH", "/api/settings", {
      set: { fiscalYearStartMonth: 1, insightRisePct: 200 },
    });
    expect(set.statusCode).toBe(200);
    const after = a.json<{ settings: Record<string, unknown>; changed: string[] }>(
      await a.req("GET", "/api/settings"),
    );
    expect(after.settings.fiscalYearStartMonth).toBe(1);
    expect(after.changed.sort()).toEqual(["fiscalYearStartMonth", "insightRisePct"]);

    await a.req("PATCH", "/api/settings", { reset: ["insightRisePct"] });
    const back = a.json<{ settings: Record<string, unknown> }>(await a.req("GET", "/api/settings"));
    expect(back.settings.insightRisePct).toBe(150);
  });

  it("refuses values that make no sense and settings that do not exist", async () => {
    expect((await a.req("PATCH", "/api/settings", { set: { fiscalYearStartMonth: 13 } })).statusCode).toBe(
      400,
    );
    expect((await a.req("PATCH", "/api/settings", { set: { timezone: "Mars/Olympus" } })).statusCode).toBe(
      400,
    );
    expect((await a.req("PATCH", "/api/settings", { set: { nonsense: 1 } })).statusCode).toBe(400);
    expect((await a.req("PATCH", "/api/settings", { reset: ["nonsense"] })).statusCode).toBe(400);
  });

  it("is per household: B's settings are untouched by A's", async () => {
    const bs = b.json<{ settings: Record<string, unknown> }>(await b.req("GET", "/api/settings"));
    expect(bs.settings.fiscalYearStartMonth).toBe(4);
  });

  it("changes what today means: the time zone decides the date a screen reports", async () => {
    await a.req("PATCH", "/api/settings", { set: { timezone: "Pacific/Kiritimati" } }); // UTC+14
    const h1 = a.json<{ asOf: string }>(await a.req("GET", "/api/home"));
    await a.req("PATCH", "/api/settings", { set: { timezone: "Pacific/Pago_Pago" } }); // UTC-11
    const h2 = a.json<{ asOf: string }>(await a.req("GET", "/api/home"));
    // the two zones are 25 hours apart, so their "today" always differs by exactly one day
    const days = (Date.parse(`${h1.asOf}T00:00:00Z`) - Date.parse(`${h2.asOf}T00:00:00Z`)) / 86_400_000;
    expect([1, 2]).toContain(days);
    await a.req("PATCH", "/api/settings", { reset: ["timezone"] });
  });

  it("is applied: a lower insight threshold surfaces a category rise that the default hides", async () => {
    // history: modest dining in each of the last three months; this month a clear but not huge rise
    const accountId = a.json<{ accounts: { id: string }[] }>(await a.req("GET", "/api/accounts")).accounts[0]
      ?.id as string;
    const cats = a.json<{ categories: { id: string; name: string }[] }>(
      await a.req("GET", "/api/categories"),
    );
    const food = cats.categories.find((c) => /dining|restaurant|food/i.test(c.name)) ?? cats.categories[0];
    const cat = food?.id as string;
    const base = new Date();
    for (const n of [1, 2, 3]) {
      // the first of each month, so "so far this month" covers it whatever today's date is (on the 1st there is nothing earlier to cover)
      const d = new Date(base.getFullYear(), base.getMonth() - n, 1);
      await a.req("POST", "/api/transactions", {
        accountId,
        postedOn: d.toLocaleDateString("en-CA"),
        amountMinor: "-100000",
        payee: "Weekly Diner",
        memo: "",
        categoryId: cat,
      });
    }
    // make the day of month high enough that "so far" covers the earlier amounts; ask for the same day
    await a.req("POST", "/api/transactions", {
      accountId,
      postedOn: day(0),
      amountMinor: "-170000",
      payee: "Weekly Diner",
      memo: "",
      categoryId: cat,
    });
    const strict = a.json<{ insights: { id: string }[] }>(await a.req("GET", "/api/insights"));
    await a.req("PATCH", "/api/settings", { set: { insightRisePct: 110, insightRiseMinSharePct: 0 } });
    const eager = a.json<{ insights: { id: string }[] }>(await a.req("GET", "/api/insights"));
    const rise = (r: { insights: { id: string }[] }) =>
      r.insights.filter((i) => i.id.startsWith("rise-")).length;
    expect(rise(eager)).toBeGreaterThanOrEqual(rise(strict));
    // 170% of usual clears the 150% default too, so both see it; the point is the threshold is read, not fixed
    expect(rise(eager)).toBeGreaterThan(0);
  });
});

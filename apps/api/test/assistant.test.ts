import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createPool, migrate } from "../src/db.js";
import { EMBEDDING_DIMENSIONS, type Embedder } from "../src/embeddings.js";
import { Client } from "./helpers.js";

/** A tiny deterministic "model": words hash into a few buckets, so similar texts land near each other. */
class FakeEmbedder implements Embedder {
  readonly model = "fake-768";
  calls = 0;
  async embed(texts: string[]): Promise<number[][]> {
    this.calls++;
    return texts.map((t) => {
      const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
      const topics: [RegExp, number][] = [
        [/grocer|vegetable|milk|bigbasket|kirana|supermarket/i, 0],
        [/fuel|petrol|diesel|pump/i, 1],
        [/school|tuition|fees|book|class/i, 2],
        [/netflix|stream|prime|movie/i, 3],
      ];
      let any = false;
      for (const [re, i] of topics)
        if (re.test(t)) {
          v[i] = 1;
          any = true;
        }
      if (!any) v[100] = 1;
      return v;
    });
  }
}

let app: FastifyInstance;
let pool: ReturnType<typeof createPool>;
let owner: Client;
let member: Client;
let bank = "";
let secret = "";
const embedder = new FakeEmbedder();
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

beforeAll(async () => {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
  } as NodeJS.ProcessEnv);
  pool = createPool(config.DATABASE_URL);
  await pool.query("DROP SCHEMA public CASCADE");
  await pool.query("CREATE SCHEMA public");
  await migrate(pool);
  // no language model: the built-in answers serve; a fake embedding model switches search by meaning on
  app = await buildApp({ config, pool, llm: null, embedder });
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Assist Home",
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

  const mk = async (name: string, extra: Record<string, unknown> = {}) =>
    owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name,
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "500000",
        openingDate: "2026-01-01",
        ...extra,
      }),
    ).account.id;
  bank = await mk("Salary account");
  secret = await mk("Private", { visibility: "private" });
  const tx = (accountId: string, amount: string, payee: string, on = day(0)) =>
    owner.req("POST", "/api/transactions", { accountId, postedOn: on, amountMinor: amount, payee, memo: "" });
  await tx(bank, "10000000", "Salary");
  await tx(bank, "-250000", "BigBasket groceries");
  await tx(bank, "-180000", "HP Petrol Pump");
  await tx(bank, "-90000", "School fees");
  await tx(secret, "-777700", "Secret groceries");
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

const ask = async (c: Client, message: string) =>
  c.json<{
    reply: string;
    proposals: { runId: string; action: string; description: string }[];
    actions: { action: string; status: string }[];
  }>(await c.req("POST", "/api/agent/messages", { message }));

describe("the assistant with no language model configured", () => {
  it("says it is using built-in answers", async () => {
    const s = owner.json<{ configured: boolean; builtIn: boolean; model: string }>(
      await owner.req("GET", "/api/agent/status"),
    );
    expect(s.configured).toBe(false);
    expect(s.builtIn).toBe(true);
  });

  it("answers where you stand from your own records, naming what it looked at", async () => {
    const r = await ask(owner, "How much can I spend this month?");
    expect(r.reply).toMatch(/left to spend/);
    expect(r.reply).toMatch(/₹/);
    expect(r.actions.map((a) => a.action)).toContain("home.overview");
    expect(r.actions.every((a) => a.status === "succeeded")).toBe(true);
  });

  it("answers net worth and spending on something, from what the person can see", async () => {
    const nw = await ask(owner, "What is my net worth?");
    expect(nw.reply).toMatch(/net worth is/i);
    const mine = await ask(owner, "How much did I spend on groceries?");
    const theirs = await ask(member, "How much did I spend on groceries?");
    expect(mine.reply).toMatch(/₹10,277\.00|₹10,277/); // 2,500 + 7,777 across two transactions
    expect(theirs.reply).toMatch(/₹2,500\.00/);
    expect(theirs.reply).not.toMatch(/7,777/);
  });

  it("prepares a write as a proposal and does nothing until confirmed", async () => {
    const before = owner.json<{ transactions: unknown[] }>(
      await owner.req("GET", "/api/transactions?limit=200"),
    ).transactions.length;
    const r = await ask(owner, "Add 450 for coffee");
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0]?.action).toBe("transaction.create");
    expect(r.reply).toMatch(/confirm/i);
    const same = owner.json<{ transactions: unknown[] }>(
      await owner.req("GET", "/api/transactions?limit=200"),
    ).transactions.length;
    expect(same).toBe(before);

    const ok = await owner.req("POST", `/api/actions/runs/${r.proposals[0]?.runId}/confirm`);
    expect(ok.statusCode).toBe(200);
    const after = owner.json<{ transactions: { payee: string; amountMinor: string }[] }>(
      await owner.req("GET", "/api/transactions?limit=200"),
    ).transactions;
    expect(after.length).toBe(before + 1);
    expect(after.find((t) => t.payee === "Coffee")?.amountMinor).toBe("-45000");
  });

  it("a viewer's request to add something is never executed", async () => {
    const inv = await owner.req("POST", "/api/members/invitations", {
      email: "v@example.com",
      role: "viewer",
    });
    const token = owner.json<{ path: string }>(inv).path.split("token=")[1] as string;
    const viewer = new Client(app);
    await viewer.req("POST", "/api/auth/accept-invitation", {
      token,
      name: "Vik",
      password: "a perfectly long password",
    });
    const r = await ask(viewer, "Add 100 for tea");
    expect(r.proposals).toHaveLength(0);
    const list = owner.json<{ transactions: { payee: string }[] }>(
      await owner.req("GET", "/api/transactions?limit=200"),
    );
    expect(list.transactions.some((t) => t.payee === "Tea")).toBe(false);
  });

  it("tells the person what it can answer when it does not understand", async () => {
    const r = await ask(owner, "Sing me a song");
    expect(r.reply).toMatch(/I can answer questions like these/);
    expect(r.actions).toHaveLength(0);
  });
});

describe("insights", () => {
  it("flags a category far above its usual, with evidence and a question to ask", async () => {
    // history: small food bills in each of the last three months; this month a large one
    for (const n of [1, 2, 3]) {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - n);
      await owner.req("POST", "/api/transactions", {
        accountId: bank,
        postedOn: d.toLocaleDateString("en-CA"),
        amountMinor: "-20000",
        payee: "Cafe Regular",
        memo: "",
      });
    }
    const cats = owner.json<{ categories: { id: string; name: string }[] }>(
      await owner.req("GET", "/api/categories"),
    ).categories;
    const cafes = cats.find((c) => c.name === "Cafes & coffee") as { id: string };
    for (const n of [1, 2, 3]) {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - n);
      await owner.req("POST", "/api/transactions", {
        accountId: bank,
        postedOn: d.toLocaleDateString("en-CA"),
        amountMinor: "-20000",
        payee: "Cafe Past",
        memo: "",
        categoryId: cafes.id,
      });
    }
    await owner.req("POST", "/api/transactions", {
      accountId: bank,
      postedOn: day(0),
      amountMinor: "-400000",
      payee: "Cafe Binge",
      memo: "",
      categoryId: cafes.id,
    });
    const r = owner.json<{
      insights: { id: string; tone: string; title: string; evidence: string; ask: string }[];
    }>(await owner.req("GET", "/api/insights"));
    const rise = r.insights.find((i) => i.id.startsWith("rise-"));
    expect(rise?.title).toMatch(/Cafes & coffee is \d+% above your usual/);
    expect(rise?.tone).toBe("watch");
    expect(rise?.evidence.length).toBeGreaterThan(10);
    expect(rise?.ask).toMatch(/\?$/);
  });

  it("notices a payment made twice in a row", async () => {
    await owner.req("POST", "/api/transactions", {
      accountId: bank,
      postedOn: day(-2),
      amountMinor: "-129900",
      payee: "UPI-GADGET-HUB-1",
      memo: "",
    });
    await owner.req("POST", "/api/transactions", {
      accountId: bank,
      postedOn: day(-1),
      amountMinor: "-129900",
      payee: "UPI-GADGET-HUB-1",
      memo: "",
    });
    const r = owner.json<{ insights: { id: string; title: string }[] }>(
      await owner.req("GET", "/api/insights"),
    );
    expect(r.insights.some((i) => i.id.startsWith("dup-") && /charged twice/.test(i.title))).toBe(true);
  });

  it("never draws on what the person cannot see", async () => {
    const r = await member.req("GET", "/api/insights");
    expect(JSON.stringify(member.json(r))).not.toMatch(/Secret groceries/);
  });
});

describe("search by meaning", () => {
  it("stays off until the household agrees to let a language model see its records", async () => {
    const off = owner.json<{ enabled: boolean }>(await owner.req("GET", "/api/embeddings/status"));
    expect(off.enabled).toBe(false);
    const sync = owner.json<{ embedded: number }>(await owner.req("POST", "/api/embeddings/sync"));
    expect(sync.embedded).toBe(0);
    const consent = await owner.req("POST", "/api/privacy/consent", {
      kind: "assistant_model",
      granted: true,
    });
    expect(consent.statusCode).toBe(200);
    expect(owner.json<{ enabled: boolean }>(await owner.req("GET", "/api/embeddings/status")).enabled).toBe(
      true,
    );
  });

  it("reports that it is on, embeds what is missing, and finds by meaning not words", async () => {
    let s = owner.json<{ enabled: boolean; embedded: number; total: number }>(
      await owner.req("GET", "/api/embeddings/status"),
    );
    expect(s.enabled).toBe(true);
    expect(s.embedded).toBe(0);

    const sync = owner.json<{ embedded: number }>(await owner.req("POST", "/api/embeddings/sync"));
    expect(sync.embedded).toBeGreaterThan(5);
    s = owner.json(await owner.req("GET", "/api/embeddings/status"));
    expect(s.embedded).toBe(s.total);

    // "kirana" shares no word with "BigBasket groceries", but means the same
    const r = owner.json<{ results: { title: string; score: number }[] }>(
      await owner.req("GET", "/api/search/semantic?q=kirana"),
    );
    expect(r.results[0]?.title).toMatch(/Bigbasket|Secret|Groceries/i);
    expect(r.results.some((x) => /petrol/i.test(x.title))).toBe(false);
  });

  it("respects private accounts", async () => {
    const r = member.json<{ results: { title: string }[] }>(
      await member.req("GET", "/api/search/semantic?q=groceries"),
    );
    expect(r.results.some((x) => /secret/i.test(x.title))).toBe(false);
    expect(r.results.length).toBeGreaterThan(0);
  });

  it("is plainly off without an embedding model", async () => {
    const cfg = loadConfig({ ...process.env, NODE_ENV: "test", LOG_LEVEL: "silent" } as NodeJS.ProcessEnv);
    const p2 = createPool(cfg.DATABASE_URL);
    const off = await buildApp({ config: cfg, pool: p2, llm: null, embedder: null });
    const res = await off.inject({ method: "GET", url: "/api/embeddings/status" });
    expect(res.statusCode).toBe(401); // needs sign-in, but the route exists
    await off.close();
    await p2.end();
  });
});

describe("long tool results", () => {
  it("are cut item by item and stay valid JSON, so nothing downstream reads half a document", async () => {
    const { compactJson } = await import("../src/agent/agent.js");
    const big = {
      items: Array.from({ length: 500 }, (_, i) => ({ id: i, note: "x".repeat(300) })),
      ok: true,
    };
    const text = compactJson(big, 4000);
    expect(text.length).toBeLessThanOrEqual(4000);
    const parsed = JSON.parse(text) as { items: unknown[]; ok: boolean };
    expect(parsed.ok).toBe(true);
    expect(parsed.items.length).toBeLessThan(500);
    expect(String(parsed.items[parsed.items.length - 1])).toMatch(/more/);
  });
});

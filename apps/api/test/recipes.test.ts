import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistry } from "../src/actions/catalog.js";
import { prepareDueRecipes } from "../src/recipes-service.js";
import { Client, freshApp } from "./helpers.js";

/** H-R9: a recipe prepares its steps; every change waits on a confirm card; "trust" only prepares the cards ahead of the day. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const tagCount = async () => Number((await app.pool.query("SELECT count(*)::int AS n FROM tags WHERE lower(name) = 'recipe-tag'")).rows[0]?.n);

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  c = new Client(app);
  const reg = await c.req("POST", "/api/auth/register", { householdName: "Recipes", name: "Owner", email: "recipes@example.com", password: "a long test password", currency: "INR" });
  expect(reg.statusCode).toBe(201);
});
afterAll(async () => close());

const steps = [
  { action: "tag.list", input: {} },
  { action: "tag.create", input: { name: "recipe-tag" } },
];

describe("recipes", () => {
  let id = "";

  it("saves steps that are real actions with valid input, and refuses the rest", async () => {
    expect((await c.req("POST", "/api/recipes", { name: "Bad", steps: [{ action: "money.vanish", input: {} }] })).statusCode).toBe(400);
    expect((await c.req("POST", "/api/recipes", { name: "Bad input", steps: [{ action: "tag.create", input: {} }] })).statusCode).toBe(400);
    expect((await c.req("POST", "/api/recipes", { name: "Empty", steps: [] })).statusCode).toBe(400);
    const ok = await c.req("POST", "/api/recipes", { name: "Tidy tags", steps });
    expect(ok.statusCode).toBe(201);
    id = c.json<{ id: string }>(ok).id;
    const list = c.json<{ recipes: { id: string; name: string; trust: boolean }[] }>(await c.req("GET", "/api/recipes"));
    expect(list.recipes.map((r) => r.name)).toContain("Tidy tags");
    expect(list.recipes.find((r) => r.id === id)?.trust).toBe(false);
  });

  it("running it reads what is a read and only PREPARES a change: nothing is written until Accept", async () => {
    const run = c.json<{ results: { step: number; status: string; runId?: string }[]; waiting: number }>(await c.req("POST", `/api/recipes/${id}/run`, {}));
    expect(run.results.map((r) => r.status)).toEqual(["succeeded", "proposed"]);
    expect(run.waiting).toBe(1);
    expect(await tagCount()).toBe(0);
    // the same card as the assistant's: Accept does the work, once
    const accept = await c.req("POST", `/api/actions/runs/${run.results[1]?.runId}/confirm`, {});
    expect(accept.statusCode).toBe(200);
    expect(await tagCount()).toBe(1);
  });

  it("keeps a log of what each run did", async () => {
    const runs = c.json<{ runs: { trigger: string; outcome: { status: string }[] }[] }>(await c.req("GET", `/api/recipes/${id}/runs`));
    expect(runs.runs).toHaveLength(1);
    expect(runs.runs[0]?.trigger).toBe("manual");
    expect(runs.runs[0]?.outcome.map((o) => o.status)).toEqual(["succeeded", "proposed"]);
  });

  it("stops at a step that cannot be prepared and says which", async () => {
    await app.pool.query("UPDATE recipes SET steps = $2::jsonb WHERE id = $1", [id, JSON.stringify([{ action: "tag.create", input: {} }, { action: "tag.list", input: {} }])]);
    const run = c.json<{ results: { status: string; error?: string }[] }>(await c.req("POST", `/api/recipes/${id}/run`, {}));
    expect(run.results).toHaveLength(1);
    expect(run.results[0]?.status).toBe("failed");
  });

  it("a trusted monthly recipe has its cards prepared once a month on its day, and still executes nothing", async () => {
    await app.pool.query("UPDATE recipes SET steps = $2::jsonb WHERE id = $1", [id, JSON.stringify([{ action: "tag.list", input: {} }, { action: "tag.create", input: { name: "monthly-tag" } }])]);
    expect((await c.req("PATCH", `/api/recipes/${id}`, { trust: true, schedule: { kind: "monthly", day: 5 } })).statusCode).toBe(200);
    const registry = buildRegistry();
    // before its day: nothing
    expect(await prepareDueRecipes(app.pool, registry, "2026-11-03")).toBe(0);
    // on its day: one card (the read is skipped), nothing written
    expect(await prepareDueRecipes(app.pool, registry, "2026-11-05")).toBe(1);
    const waiting = await app.pool.query("SELECT action, status, source FROM action_runs WHERE status = 'proposed' AND source = 'job'");
    expect(waiting.rows).toEqual([{ action: "tag.create", status: "proposed", source: "job" }]);
    expect(Number((await app.pool.query("SELECT count(*)::int AS n FROM tags WHERE name = 'monthly-tag'")).rows[0]?.n)).toBe(0);
    // cards a recipe prepared ahead stay waiting for days (an assistant card lapses in an hour), and then lapse too
    const pending = c.json<{ pending: { runId: string; action: string }[] }>(await c.req("GET", "/api/actions/pending"));
    expect(pending.pending.map((p) => p.action)).toContain("tag.create");
    await app.pool.query("UPDATE action_runs SET created_at = now() - interval '2 days' WHERE source = 'job'");
    expect((await c.req("GET", "/api/actions/pending")).body).toContain("tag.create");
    await app.pool.query("UPDATE action_runs SET created_at = now() - interval '8 days' WHERE source = 'job'");
    expect((await c.req("GET", "/api/actions/pending")).body).not.toContain("tag.create");
    await app.pool.query("UPDATE action_runs SET created_at = now() WHERE source = 'job'");
    // not twice in the same month, but again next month
    expect(await prepareDueRecipes(app.pool, registry, "2026-11-20")).toBe(0);
    expect(await prepareDueRecipes(app.pool, registry, "2026-12-05")).toBe(1);
    const log = await app.pool.query("SELECT count(*)::int AS n FROM recipe_runs WHERE recipe_id = $1 AND trigger = 'schedule'", [id]);
    expect(log.rows[0]?.n).toBe(2);
  });

  it("an untrusted recipe is never prepared on its own", async () => {
    await c.req("PATCH", `/api/recipes/${id}`, { trust: false });
    expect(await prepareDueRecipes(app.pool, buildRegistry(), "2027-01-10")).toBe(0);
  });

  it("can be deleted, with its log", async () => {
    expect((await c.req("DELETE", `/api/recipes/${id}`)).statusCode).toBe(200);
    expect((await c.req("GET", `/api/recipes/${id}/runs`)).statusCode).toBe(404);
    expect(Number((await app.pool.query("SELECT count(*)::int AS n FROM recipe_runs WHERE recipe_id = $1", [id])).rows[0]?.n)).toBe(0);
  });
});

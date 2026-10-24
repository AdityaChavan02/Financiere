import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** C-021: a rule that can never win because an earlier, broader one already files the same payments elsewhere. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let food = "";
let shopping = "";

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  expect(
    (
      await c.req("POST", "/api/auth/register", {
        householdName: "Shadow",
        name: "Owner",
        email: "shadow@example.com",
        password: "a long shadow password",
        currency: "INR",
      })
    ).statusCode,
  ).toBe(201);
  const cat = async (name: string) =>
    c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind: "expense", parentId: null }))
      .id;
  food = await cat("Shadow test food");
  shopping = await cat("Shadow test shopping");
});
afterAll(async () => close());

const rule = (name: string, op: string, value: string, categoryId: string, priority?: number) =>
  c.req("POST", "/api/rules", {
    name,
    conditions: { match: "all", items: [{ field: "payee", op, value }] },
    actions: [{ type: "set_category", categoryId }],
    ...(priority ? { priority } : {}),
  });
const warningsOf = (r: { body: string }) => c.json<{ id: string; warnings: string[] }>(r as never).warnings;

describe("a rule hidden behind an earlier, broader one", () => {
  it("says so when it is created, naming the rule in front", async () => {
    const first = await rule("Anything Amazon", "contains", "amazon", shopping);
    expect(first.statusCode).toBe(201);
    expect(warningsOf(first)).toEqual([]);
    const second = await rule("Amazon Prime", "contains", "amazon prime", food);
    expect(second.statusCode).toBe(201);
    const w = warningsOf(second);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("Anything Amazon");
  });

  it("is quiet when the rules agree, when the broader one comes after, or when they are about different words", async () => {
    expect(warningsOf(await rule("Swiggy one", "contains", "swiggy", food))).toEqual([]);
    expect(warningsOf(await rule("Swiggy two", "contains", "swiggy instamart", food))).toEqual([]); // same category
    expect(warningsOf(await rule("Uber trips", "contains", "uber", shopping))).toEqual([]);
    expect(warningsOf(await rule("Uber Eats", "contains", "uber eats", food, 5))).toEqual([]); // placed ahead
  });

  it("reordering reports every rule the new order hides", async () => {
    const list = c.json<{ rules: { id: string; name: string }[] }>(await c.req("GET", "/api/rules")).rules;
    const byName = new Map(list.map((r) => [r.name, r.id]));
    // put "Amazon Prime" behind "Anything Amazon" again, after having moved it in front
    const ids = list.map((r) => r.id);
    const without = ids.filter((i) => i !== byName.get("Anything Amazon"));
    const front = [byName.get("Anything Amazon") as string, ...without];
    const back = [...without, byName.get("Anything Amazon") as string];
    const hidden = c.json<{ ok: boolean; warnings: string[] }>(
      await c.req("PUT", "/api/rules/order", { ids: front }),
    );
    expect(hidden.warnings.some((x) => x.includes("Amazon Prime"))).toBe(true);
    const fine = c.json<{ ok: boolean; warnings: string[] }>(
      await c.req("PUT", "/api/rules/order", { ids: back }),
    );
    expect(fine.warnings.some((x) => x.includes("Amazon Prime"))).toBe(false);
  });
});

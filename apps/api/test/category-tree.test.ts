import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let account = "";

interface Cat {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  icon: string;
  color: string;
}
const cats = async () =>
  owner.json<{ categories: Cat[] }>(await owner.req("GET", "/api/categories")).categories;

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Tree Home",
    name: "Owner",
    email: "owner@example.com",
    password: "an owner password long",
    currency: "INR",
  });
  account = owner.json<{ account: { id: string } }>(
    await owner.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2026-01-01",
    }),
  ).account.id;
});

afterAll(async () => {
  await close();
});

describe("the built-in category tree", () => {
  it("is there from the start, nested, and every category has an icon", async () => {
    const all = await cats();
    expect(all.length).toBeGreaterThan(250);
    const byId = new Map(all.map((c) => [c.id, c]));
    const petrol = all.find((c) => c.name === "Petrol");
    const fuel = byId.get(petrol?.parentId ?? "");
    const transport = byId.get(fuel?.parentId ?? "");
    expect(fuel?.name).toBe("Fuel");
    expect(transport?.name).toBe("Transport & fuel");
    expect(transport?.parentId).toBeNull();
    expect(petrol?.icon).toBe("fuel");
    expect(all.filter((c) => c.icon === "tag").length).toBeLessThan(all.length / 5);
  });

  it("adding it again changes nothing", async () => {
    const before = (await cats()).length;
    const r = owner.json<{ added: number }>(await owner.req("POST", "/api/categories/catalogue"));
    expect(r.added).toBe(0);
    expect((await cats()).length).toBe(before);
  });

  it("adopts what a household already named instead of duplicating it", async () => {
    const mk = await owner.req("POST", "/api/categories", { name: "Fuel stations", kind: "expense" });
    expect(mk.statusCode).toBe(201);
    const roots = (await cats()).filter((c) => c.parentId === null && c.name === "Groceries");
    expect(roots).toHaveLength(1);
  });

  it("gives a new category an icon from its name, and lets the person change it and the colour", async () => {
    const r = await owner.req("POST", "/api/categories", { name: "Dental floss", kind: "expense" });
    const id = owner.json<{ id: string }>(r).id;
    expect((await cats()).find((c) => c.id === id)?.icon).toBe("smile");
    await owner.req("PATCH", `/api/categories/${id}`, { icon: "gem", color: "#112233" });
    const c = (await cats()).find((x) => x.id === id);
    expect(c?.icon).toBe("gem");
    expect(c?.color).toBe("#112233");
  });

  it("allows the same name under different parents but not twice under one", async () => {
    const all = await cats();
    const health = all.find((c) => c.name === "Health" && c.parentId === null) as Cat;
    const travel = all.find((c) => c.name === "Travel" && c.parentId === null) as Cat;
    const a = await owner.req("POST", "/api/categories", {
      name: "Other things",
      kind: "expense",
      parentId: health.id,
    });
    const b = await owner.req("POST", "/api/categories", {
      name: "Other things",
      kind: "expense",
      parentId: travel.id,
    });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    const dup = await owner.req("POST", "/api/categories", {
      name: "other THINGS",
      kind: "expense",
      parentId: health.id,
    });
    expect(dup.statusCode).toBe(409);
  });

  it("will not put a category inside its own sub-category", async () => {
    const all = await cats();
    const fuel = all.find((c) => c.name === "Fuel") as Cat;
    const petrol = all.find((c) => c.name === "Petrol") as Cat;
    const r = await owner.req("PATCH", `/api/categories/${fuel.id}`, { parentId: petrol.id });
    expect(r.statusCode).toBe(400);
  });
});

describe("payee names and suggestions", () => {
  it("shows the person-friendly payee next to the raw one", async () => {
    await owner.req("POST", "/api/transactions", {
      accountId: account,
      postedOn: "2026-02-03",
      amountMinor: "-45000",
      payee: "UPI/DR/403812345678/ZOMATO LTD/HDFC/zomato@hdfc/Payment",
      memo: "",
    });
    const list = owner.json<{ transactions: { payee: string; payeeClean: string }[] }>(
      await owner.req("GET", "/api/transactions?limit=5"),
    );
    expect(list.transactions[0]?.payeeClean).toBe("Zomato Ltd");
    expect(list.transactions[0]?.payee).toContain("403812345678");
  });

  it("suggests from the words, then from what the household did before, with the reason", async () => {
    const first = owner.json<{ categories: { name: string; path: string; reason: string }[] }>(
      await owner.req("GET", "/api/suggest?payee=" + encodeURIComponent("UPI-SWIGGY-ORDER-77")),
    );
    expect(first.categories[0]?.name).toBe("Food delivery");
    expect(first.categories[0]?.path).toBe("Food & dining > Food delivery");

    // the household puts Swiggy under Groceries; that wins next time
    const groceries = (await cats()).find((c) => c.name === "Groceries" && c.parentId === null) as Cat;
    await owner.req("POST", "/api/transactions", {
      accountId: account,
      postedOn: "2026-02-04",
      amountMinor: "-30000",
      payee: "UPI-SWIGGY-ORDER-78",
      memo: "",
      categoryId: groceries.id,
    });
    const second = owner.json<{ categories: { name: string; reason: string }[] }>(
      await owner.req("GET", "/api/suggest?payee=" + encodeURIComponent("UPI-SWIGGY-ORDER-79")),
    );
    expect(second.categories[0]?.name).toBe("Groceries");
    expect(second.categories[0]?.reason).toMatch(/before/);
  });

  it("needs a signed-in person", async () => {
    expect((await new Client(app).req("GET", "/api/suggest?payee=x")).statusCode).toBe(401);
  });
});

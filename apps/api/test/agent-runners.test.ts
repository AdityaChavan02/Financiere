import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import head from "../src/agent/intent-head.json" with { type: "json" };
import { intentModel } from "../src/agent/intent-model.js";
import { descriptionOf, extractAmount, findInText, nameAfter, wordsToNumber } from "../src/agent/slots.js";
import { Client, freshApp } from "./helpers.js";

const classes = head.classes as string[];
const W = head.W as number[][];
const vec = (intent: string) => (W[classes.indexOf(intent)] as number[]).map((x) => x * 8);

describe("details taken from a sentence", () => {
  it("reads amounts the way the money reader does", () => {
    const a = (t: string) => extractAmount(t)?.minor?.toString();
    expect(a("add 450 for coffee")).toBe("45000");
    expect(a("Rs 1,299 for the shirt")).toBe("129900");
    expect(a("₹12,000 rent")).toBe("1200000");
    expect(a("paid rs. 90/- for tea")).toBe("9000");
    expect(a("budget of 2k")).toBe("200000");
    expect(a("saved 1.5 lakh")).toBe("15000000");
    expect(a("1,50,000 in my fd")).toBe("15000000");
    expect(a("four hundred and fifty rupees")).toBe("45000");
    expect(a("two thousand five hundred")).toBe("250000");
  });

  it("does not take a date, an ordinal or a percentage for an amount", () => {
    expect(extractAmount("remind me on the 5th")).toBeNull();
    expect(extractAmount("it is 7.5% a year")).toBeNull();
    expect(extractAmount("pay 450 on the 5th")?.minor).toBe(45000n);
  });

  it("turns number words into a number, and refuses other words", () => {
    expect(wordsToNumber(["two", "lakh"])).toBe(200000);
    expect(wordsToNumber(["one", "hundred", "and", "twenty"])).toBe(120);
    expect(wordsToNumber(["hello"])).toBeNull();
  });

  it("finds the household's own name for a thing, with everyday words, and never guesses between two", () => {
    const cats = [{ id: "1", name: "Groceries" }, { id: "2", name: "Fuel" }, { id: "3", name: "Dining out" }, { id: "4", name: "Rent" }];
    expect(findInText("set my groceries budget", cats)?.id).toBe("1");
    expect(findInText("petrol budget", cats)?.id).toBe("2");
    expect(findInText("restaurant spend", cats)?.id).toBe("3");
    expect(findInText("grocerys", cats)?.id).toBe("1");
    expect(findInText("a budget for something else", cats)).toBeNull();
    expect(findInText("food", [{ id: "a", name: "Food delivery" }, { id: "b", name: "Food court" }])).toBeNull();
  });

  it("takes a new name and a description from the sentence", () => {
    expect(nameAfter("add a category called pets", ["category"])).toBe("Pets");
    expect(nameAfter("create a tag for tax saving", ["tag"])).toBe("Tax Saving");
    expect(nameAfter("make a new tag named Diwali", ["tag"])).toBe("Diwali");
    expect(descriptionOf("spent 450 on coffee at Blue Tokai", "450")).toBe("Coffee At Blue Tokai");
    expect(descriptionOf("paid Raju 2000", "2000")).toBe("Paid Raju");
  });
});

// sentences the stand-in model knows, each as the intent it stands for
const known: Record<string, string> = {
  "set my groceries budget to 9k": "set_budget",
  "set a budget of 5000": "set_budget",
  "i spent 450 on coffee": "add_expense",
  "got 5000 from raju": "add_income",
  "create a category called pets": "create_category",
  "add a tag called trip": "create_tag",
  "mark the broadband as paid": "mark_bill_paid",
  "skip the netflix this month": "skip_bill",
  "delete that last payment": "delete_transaction",
  "that was fuel not shopping": "recategorise",
  "copy last month's budget": "copy_budget",
  "the dollar is 84.2 rupees today": "set_fx_rate",
  "always put swiggy under groceries": "create_rule",
};
const stub = intentModel(async (t) => (known[t] ? vec(known[t] as string) : new Array(384).fill(0)));

describe("changes the assistant prepares from a sentence", () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;
  let c: Client;
  let accountId = "";
  type Turn = { reply: string; proposals: { runId: string; action: string; input: Record<string, unknown> }[]; commands: unknown[] };
  const ask = async (message: string) => c.json<Turn>(await c.req("POST", "/api/agent/messages", { message }));
  const names = async () => (c.json<{ categories: { id: string; name: string; kind: string }[] }>(await c.req("GET", "/api/categories"))).categories;

  beforeAll(async () => {
    ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }, { intentModel: stub }));
    c = new Client(app);
    await c.req("POST", "/api/auth/register", { householdName: "Runners", name: "Owner", email: "runners@example.com", password: "a long test password", currency: "INR" });
    const acc = c.json<{ account: { id: string } }>(await c.req("POST", "/api/accounts", { name: "Cash wallet", kind: "cash", currency: "INR", openingBalanceMinor: "100000", openingDate: "2026-01-01" }));
    accountId = acc.account.id;
  });
  afterAll(async () => close());

  it("sets a budget: category from the household's list, amount from the sentence, a card to accept, nothing saved yet", async () => {
    const cats = await names();
    const groceries = cats.find((x) => /grocer/i.test(x.name));
    expect(groceries, "the default categories include groceries").toBeDefined();
    const r = await ask("set my groceries budget to 9k");
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0]?.action).toBe("budget.set");
    expect(r.proposals[0]?.input).toMatchObject({ categoryId: groceries?.id, amountMinor: "90000000".slice(0, 6) });
    expect(r.reply).toMatch(/Nothing is saved until you do/);
    // accepting it does the change
    const done = c.json<{ status: string }>(await c.req("POST", `/api/actions/runs/${r.proposals[0]?.runId}/confirm`));
    expect(done.status).toBe("succeeded");
  });

  it("asks for the one missing detail instead of guessing", async () => {
    const r = await ask("set a budget of 5000");
    expect(r.proposals).toHaveLength(0);
    expect(r.reply).toMatch(/Which category is the budget for/);
  });

  it("adds an expense and income from plain sentences, to the only account, with the right sign", async () => {
    const e = await ask("i spent 450 on coffee");
    expect(e.proposals[0]?.action).toBe("transaction.create");
    expect(e.proposals[0]?.input).toMatchObject({ accountId, amountMinor: "-45000" });
    const i = await ask("got 5000 from raju");
    expect(i.proposals[0]?.input).toMatchObject({ accountId, amountMinor: "500000" });
  });

  it("creates a category and a tag with the name from the sentence", async () => {
    const cat = await ask("create a category called pets");
    expect(cat.proposals[0]?.action).toBe("category.create");
    expect(cat.proposals[0]?.input).toMatchObject({ name: "Pets", kind: "expense" });
    const tag = await ask("add a tag called trip");
    expect(tag.proposals[0]?.input).toMatchObject({ name: "Trip" });
  });

  it("deletes or recategorises the latest transaction only after the person accepts, and says which one", async () => {
    const cats = await names();
    const fuel = cats.find((x) => /fuel/i.test(x.name));
    const tx = c.json<{ transaction: { id: string } }>(await c.req("POST", "/api/transactions", { accountId, postedOn: "2026-06-01", amountMinor: "-80000", payee: "Indian Oil", memo: "" }));
    const del = await ask("delete that last payment");
    expect(del.proposals[0]?.action).toBe("transaction.delete");
    expect(del.proposals[0]?.input).toEqual({ id: tx.transaction.id });
    expect(del.reply).toMatch(/Indian Oil/);
    // nothing is deleted until accepted
    expect((await c.req("GET", `/api/transactions?q=Indian`)).statusCode).toBe(200);
    expect(c.json<{ transactions: unknown[] }>(await c.req("GET", "/api/transactions?q=Indian")).transactions).toHaveLength(1);
    if (fuel) {
      const re = await ask("that was fuel not shopping");
      expect(re.proposals[0]?.action).toBe("transaction.update");
      expect(re.proposals[0]?.input).toMatchObject({ id: tx.transaction.id, categoryId: fuel.id });
    }
    await c.req("POST", `/api/actions/runs/${del.proposals[0]?.runId}/confirm`);
    expect(c.json<{ transactions: unknown[] }>(await c.req("GET", "/api/transactions?q=Indian")).transactions).toHaveLength(0);
  });

  it("copies the budget, sets an exchange rate and makes a rule from the sentence", async () => {
    const copy = await ask("copy last month's budget");
    expect(copy.proposals[0]?.action).toBe("budget.copy");
    const fx = await ask("the dollar is 84.2 rupees today");
    expect(fx.proposals[0]?.action).toBe("fx.set_rate");
    expect(fx.proposals[0]?.input).toMatchObject({ from: "USD", to: "INR", rate: "84.2" });
    const rule = await ask("always put swiggy under groceries");
    expect(rule.proposals[0]?.action).toBe("rule.from_payee");
    expect(rule.proposals[0]?.input).toMatchObject({ payee: "Swiggy", applyToExisting: false });
  });

  it("asks which bill when it cannot tell, and never marks one paid by itself", async () => {
    const r = await ask("mark the broadband as paid");
    expect(r.proposals).toHaveLength(0);
    expect(r.reply).toMatch(/Which bill|no bills/);
  });
});

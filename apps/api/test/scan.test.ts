import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** What the server tells the scan screen: which account, which category, and whether it is already recorded. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let bank = "";
let card = "";
let cash = "";
let food = "";
let foodName = "";

const ymd = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

interface Suggest {
  accounts: { id: string; reason: string }[];
  category: { name: string; source: string } | null;
  matches: { id: string; strong: boolean; reason: string; hasAttachment: boolean }[];
  series: { id: string; name: string }[];
  policy: { id: string } | null;
}
const suggest = async (body: Record<string, unknown>) =>
  c.json<Suggest>(await c.req("POST", "/api/scan/suggest", body));

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Home",
    name: "Asha",
    email: "asha@example.com",
    password: "a long enough password 1",
  });
  const acct = async (name: string, kind: string, last4: string) =>
    c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name,
        kind,
        currency: "INR",
        last4,
        openingBalanceMinor: "0",
        openingDate: "2020-01-01",
      }),
    ).account.id;
  bank = await acct("HDFC Savings", "bank", "6900");
  card = await acct("ICICI Card", "credit_card", "8812");
  cash = await acct("Wallet", "cash", "");
  const cats = c.json<{ categories: { id: string; name: string }[] }>(
    await c.req("GET", "/api/categories"),
  ).categories;
  const picked = cats.find((x) => x.name === "Groceries") ?? (cats[0] as { id: string; name: string });
  food = picked.id;
  foodName = picked.name;
  // history: Swiggy has been food before
  await c.req("POST", "/api/transactions", {
    accountId: bank,
    postedOn: ymd(-20),
    amountMinor: "-30000",
    payee: "UPI-SWIGGY-ORDER",
    memo: "",
    categoryId: food,
  });
  await c.req("POST", "/api/transactions", {
    accountId: bank,
    postedOn: ymd(-2),
    amountMinor: "-45600",
    payee: "UPI-SWIGGY-INSTAMART-1",
    memo: "",
  });
});
afterAll(async () => close());

describe("scan suggestions", () => {
  it("picks the account by the card's last four digits, and by cash", async () => {
    expect(
      (await suggest({ kind: "receipt", payee: "Cafe", amountMinor: "10000", date: ymd(0), last4: "8812" }))
        .accounts[0]?.id,
    ).toBe(card);
    expect(
      (await suggest({ kind: "receipt", payee: "Cafe", amountMinor: "10000", date: ymd(0), mode: "cash" }))
        .accounts[0]?.id,
    ).toBe(cash);
    expect(
      (await suggest({ kind: "receipt", payee: "Cafe", amountMinor: "10000", date: ymd(0), last4: "6900" }))
        .accounts[0]?.reason,
    ).toMatch(/ends in 6900/);
  });

  it("suggests the category the household already uses for that payee", async () => {
    const s = await suggest({ kind: "receipt", payee: "Swiggy", amountMinor: "20000", date: ymd(0) });
    expect(s.category).toMatchObject({ name: foodName, source: "learned" });
  });

  it("recognises a receipt for a payment that is already in the books, and does not offer to count it twice", async () => {
    const s = await suggest({
      kind: "receipt",
      payee: "Swiggy Instamart",
      amountMinor: "45600",
      date: ymd(-2),
    });
    expect(s.matches).toHaveLength(1);
    expect(s.matches[0]?.strong).toBe(true);
    // a different amount is a different payment
    expect(
      (await suggest({ kind: "receipt", payee: "Swiggy Instamart", amountMinor: "45700", date: ymd(-2) }))
        .matches,
    ).toHaveLength(0);
    // a week later is a different payment
    expect(
      (await suggest({ kind: "receipt", payee: "Swiggy Instamart", amountMinor: "45600", date: ymd(5) }))
        .matches,
    ).toHaveLength(0);
  });

  it("knows a bill or a policy it already tracks", async () => {
    await c.req("POST", "/api/recurring", {
      name: "Airtel postpaid",
      kind: "bill",
      payee: "Airtel",
      amountMinor: "59900",
      frequency: "monthly",
      dayOfMonth: 15,
      accountId: bank,
    });
    expect(
      (await suggest({ kind: "bill", payee: "airtel", amountMinor: "59900" })).series.map((x) => x.name),
    ).toEqual(["Airtel postpaid"]);
    await c.req("POST", "/api/ledger/policies", {
      name: "Star Health",
      policyNo: "P/700011/01/2027/003412",
      kind: "health",
    });
    expect((await suggest({ kind: "policy", policyNo: "p/700011/01/2027/003412" })).policy).not.toBeNull();
    expect((await suggest({ kind: "policy", policyNo: "NOPE" })).policy).toBeNull();
  });

  it("only ever sees the fields that were read, and refuses nonsense", async () => {
    expect(
      (await c.req("POST", "/api/scan/suggest", { kind: "receipt", amountMinor: "100", last4: "12" }))
        .statusCode,
    ).toBe(400);
    expect((await c.req("POST", "/api/scan/suggest", { kind: "nonsense" })).statusCode).toBe(400);
    const other = new Client(app);
    expect((await other.req("POST", "/api/scan/suggest", { kind: "receipt" })).statusCode).toBe(401);
  });
});

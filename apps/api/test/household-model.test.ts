import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * The household's own history teaches the categoriser. A coffee shop the dictionary has never heard of is filed
 * under the category the household already uses for other coffee shops, and says it is a guess.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let accountId = "";

beforeAll(async () => {
  ({ app, close } = await freshApp());
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Model Home",
    name: "Asha",
    email: "asha.model@example.com",
    password: "correct-horse-battery",
    currency: "INR",
  });
  const a = owner.json<{ account: { id: string } }>(
    await owner.req("POST", "/api/accounts", {
      name: "Current",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2026-03-31",
    }),
  );
  accountId = a.account.id;
});
afterAll(async () => {
  await close();
});

const line = (date: string, description: string, amountMinor: string) => ({
  line: 1,
  date,
  description,
  reference: "",
  amountMinor,
  balanceMinor: null,
});
const commit = (rows: ReturnType<typeof line>[]) =>
  owner.req("POST", "/api/import/commit", { accountId, filename: "history.csv", rows });

describe("the household model on the import path", () => {
  it("files a new coffee shop under the household's own coffee category, and says it is a guess", async () => {
    // history the dictionary knows: these get their category from the built-in list
    const history = await commit([
      line("2026-04-01", "CAFE COFFEE DAY", "-30000"),
      line("2026-04-03", "CAFE COFFEE DAY", "-25000"),
      line("2026-04-05", "BLUE TOKAI COFFEE", "-35000"),
      line("2026-04-07", "BLUE TOKAI COFFEE", "-32000"),
    ]);
    expect(history.statusCode).toBe(201);

    // a shop the dictionary does not know, whose name shares the word "coffee" with the history
    const fresh = await commit([line("2026-04-12", "BROWN BEAN COFFEE ROASTERS", "-40000")]);
    expect(fresh.statusCode).toBe(201);

    const list = owner.json<{ transactions: { payee: string; categoryId: string | null; categorizedBy: string }[] }>(
      await owner.req("GET", "/api/transactions?limit=50"),
    );
    const brown = list.transactions.find((t) => t.payee === "BROWN BEAN COFFEE ROASTERS");
    const cafe = list.transactions.find((t) => t.payee === "CAFE COFFEE DAY");
    expect(brown?.categoryId).toBeTruthy();
    expect(brown?.categoryId).toBe(cafe?.categoryId);
    expect(brown?.categorizedBy).toBe("model");
  });
});

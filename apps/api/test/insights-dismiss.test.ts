import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** A person can dismiss or put off an insight; each kind shows once on the home screen. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};
interface Ins {
  id: string;
  kind: string;
}
const insights = async () => c.json<{ insights: Ins[] }>(await c.req("GET", "/api/insights")).insights;
const homeInsights = async () => c.json<{ insights: Ins[] }>(await c.req("GET", "/api/home")).insights;

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Dismiss",
    name: "Owner",
    email: "dismiss@example.com",
    password: "a long dismiss password",
    currency: "INR",
  });
  const acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2020-01-01",
    }),
  ).account.id;
  for (const payee of ["GADGET HUB ONE", "WATCH SHOP TWO"])
    for (const off of [-2, -1])
      await c.req("POST", "/api/transactions", {
        accountId: acct,
        postedOn: day(off),
        amountMinor: "-129900",
        payee,
        memo: "",
      });
});
afterAll(async () => close());

describe("insight dismissals and kinds", () => {
  it("gives every insight one of six kinds, and shows one card per kind on the home screen", async () => {
    const all = await insights();
    expect(all.filter((i) => i.id.startsWith("dup-")).length).toBeGreaterThanOrEqual(2);
    expect(
      all.every((i) => ["spending", "saving", "regular", "duplicates", "budget", "tidy"].includes(i.kind)),
    ).toBe(true);
    const home = await homeInsights();
    expect(home.filter((i) => i.kind === "duplicates")).toHaveLength(1);
  }, 60_000);

  it("a dismissed insight stays away, and comes back when undone", async () => {
    const dup = (await insights()).find((i) => i.id.startsWith("dup-")) as Ins;
    expect((await c.req("POST", "/api/insights/dismiss", { id: dup.id })).statusCode).toBe(204);
    expect((await insights()).some((i) => i.id === dup.id)).toBe(false);
    expect((await c.req("DELETE", `/api/insights/dismiss?id=${encodeURIComponent(dup.id)}`)).statusCode).toBe(
      204,
    );
    expect((await insights()).some((i) => i.id === dup.id)).toBe(true);
  }, 60_000);

  it("an insight put off for some days is hidden, with the day it returns on recorded", async () => {
    const dup = (await insights()).find((i) => i.id.startsWith("dup-")) as Ins;
    await c.req("POST", "/api/insights/dismiss", { id: dup.id, days: 7 });
    expect((await insights()).some((i) => i.id === dup.id)).toBe(false);
    const row = await app.pool.query("SELECT state, until FROM insight_dismissals WHERE insight_key = $1", [
      dup.id,
    ]);
    expect(row.rows[0]?.state).toBe("snoozed");
    expect(row.rows[0]?.until).toBeTruthy();
  }, 60_000);

  it("says how far to trust the figures: how much is unsorted and how recent the books are", async () => {
    const dq = c.json<{
      dataQuality: {
        uncategorisedShare: number;
        lastTransactionDate: string | null;
        uncountedForeign: number;
      };
    }>(await c.req("GET", "/api/insights")).dataQuality;
    expect(dq.uncategorisedShare).toBe(1);
    expect(dq.lastTransactionDate).toBe(day(-1));
    expect(dq.uncountedForeign).toBe(0);
  }, 60_000);
});

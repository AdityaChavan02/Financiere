import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** H-R10: a member sees who can see their accounts, including whether the head of the household can, and what changed. */
let app: FastifyInstance;
let close: () => Promise<void>;
let head: Client;
let mia: Client;
let headId = "";
let miaId = "";

type Overview = {
  accounts: {
    id: string;
    name: string;
    visibility: string;
    sharedWith: { name: string }[];
    headsWhoSee: string[];
  }[];
  heads: string[];
  sharedWithMe: { name: string; ownerName: string; permission: string }[];
  changes: { accountName: string; by: string; detail: { visibility: string; shares: number } }[];
};

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  head = new Client(app);
  await head.req("POST", "/api/auth/register", {
    householdName: "Overview Home",
    name: "Head",
    email: "head@example.com",
    password: "a head password long",
    currency: "INR",
  });
  headId = head.json<{ user: { id: string } }>(await head.req("GET", "/api/auth/me")).user.id;
  const inv = await head.req("POST", "/api/members/invitations", {
    email: "mia@example.com",
    role: "member",
  });
  const token = head.json<{ path: string }>(inv).path.split("token=")[1] as string;
  mia = new Client(app);
  await mia.req("POST", "/api/auth/accept-invitation", {
    token,
    name: "Mia",
    password: "a perfectly long password",
  });
  miaId = mia.json<{ user: { id: string } }>(await mia.req("GET", "/api/auth/me")).user.id;
});
afterAll(async () => close());

const make = async (name: string) =>
  mia.json<{ account: { id: string } }>(
    await mia.req("POST", "/api/accounts", {
      name,
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2020-01-01",
    }),
  ).account.id;
const overview = async (c: Client) => c.json<Overview>(await c.req("GET", "/api/accounts/access-overview"));

describe("who can see my accounts", () => {
  it("says the head sees a household account, stops when it is made private, and returns when it is shared with them by name", async () => {
    const acct = await make("Mia savings");
    let o = await overview(mia);
    const row = () => o.accounts.find((a) => a.id === acct);
    expect(o.heads).toEqual(["Head"]);
    expect(row()?.headsWhoSee).toEqual(["Head"]);

    expect(
      (await mia.req("PUT", `/api/accounts/${acct}/sharing`, { visibility: "private", shares: [] }))
        .statusCode,
    ).toBe(200);
    o = await overview(mia);
    expect(row()).toMatchObject({ visibility: "private", headsWhoSee: [], sharedWith: [] });
    // and the head really cannot see it
    const theirs = head.json<{ accounts: { id: string }[] }>(await head.req("GET", "/api/accounts"));
    expect(theirs.accounts.some((a) => a.id === acct)).toBe(false);

    expect(
      (
        await mia.req("PUT", `/api/accounts/${acct}/sharing`, {
          visibility: "private",
          shares: [{ userId: headId, permission: "read" }],
        })
      ).statusCode,
    ).toBe(200);
    o = await overview(mia);
    expect(row()?.headsWhoSee).toEqual(["Head"]);
    expect(row()?.sharedWith.map((s) => s.name)).toEqual(["Head"]);

    const mine = (await overview(head)).sharedWithMe;
    expect(mine).toEqual([
      expect.objectContaining({ name: "Mia savings", ownerName: "Mia", permission: "read" }),
    ]);
  });

  it("lists the changes to sharing, newest first, only for accounts the person owns", async () => {
    const o = await overview(mia);
    expect(o.changes.length).toBeGreaterThanOrEqual(2);
    expect(o.changes[0]).toMatchObject({
      accountName: "Mia savings",
      by: "Mia",
      detail: { visibility: "private", shares: 1 },
    });
    // the head owns no account here, so nothing of Mia's changes is shown to them
    expect((await overview(head)).changes).toEqual([]);
    expect(miaId).not.toBe(headId);
  });
});

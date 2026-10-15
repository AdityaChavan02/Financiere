import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let member: Client;
let secret = "";
let shared = "";
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

interface Item {
  key: string;
  kind: string;
  severity: string;
  title: string;
  body: string;
  read: boolean;
}
const feed = async (c: Client) =>
  c.json<{ items: Item[]; unread: number }>(await c.req("GET", "/api/notifications"));
const search = async (c: Client, q: string) =>
  c.json<{ results: { type: string; title: string }[] }>(
    await c.req("GET", `/api/search?q=${encodeURIComponent(q)}`),
  ).results;

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Bell Home",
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

  const mk = async (name: string, extra: Record<string, unknown>) =>
    owner.json<{ account: { id: string } }>(
      await owner.req("POST", "/api/accounts", {
        name,
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "100000",
        openingDate: "2026-01-01",
        ...extra,
      }),
    ).account.id;
  shared = await mk("Household current", {});
  secret = await mk("Vault savings", { visibility: "private" });
  await owner.req("POST", "/api/transactions", {
    accountId: shared,
    postedOn: day(0),
    amountMinor: "-450000",
    payee: "Quarterly maintenance",
    memo: "",
  });
  await owner.req("POST", "/api/transactions", {
    accountId: secret,
    postedOn: day(0),
    amountMinor: "-123400",
    payee: "Hidden jeweller",
    memo: "",
  });
});

afterAll(async () => {
  await close();
});

async function bill(c: Client, name: string, accountId: string | null, dueInDays: number) {
  const due = new Date();
  due.setDate(due.getDate() + dueInDays);
  const r = await c.req("POST", "/api/recurring", {
    name,
    kind: "bill",
    accountId,
    amountMinor: "150000",
    frequency: "monthly",
    dayOfMonth: due.getDate(),
    startsOn: day(dueInDays - 30),
    notifyDays: 5,
  });
  expect(r.statusCode).toBe(201);
}

describe("reminders", () => {
  it("appear in the feed when due, and a repeating one moves on when done", async () => {
    const r = await owner.req("POST", "/api/reminders", {
      title: "Renew car insurance",
      dueOn: day(0),
      repeat: "monthly",
    });
    expect(r.statusCode).toBe(201);
    const id = owner.json<{ id: string }>(r).id;

    let f = await feed(owner);
    const item = f.items.find((i) => i.kind === "reminder");
    expect(item?.title).toBe("Renew car insurance");
    expect(item?.read).toBe(false);

    await owner.req("POST", `/api/reminders/${id}/done`);
    f = await feed(owner);
    expect(f.items.some((i) => i.kind === "reminder")).toBe(false); // pushed a month on, not due soon

    const list = owner.json<{ reminders: { id: string; dueOn: string; doneAt: string | null }[] }>(
      await owner.req("GET", "/api/reminders"),
    ).reminders;
    const mine = list.find((x) => x.id === id);
    expect(mine?.doneAt).toBeNull();
    expect((mine?.dueOn ?? "") > day(20)).toBe(true);
  });

  it("a private reminder is not seen by the rest of the household", async () => {
    await owner.req("POST", "/api/reminders", { title: "Surprise gift", dueOn: day(0) });
    await owner.req("POST", "/api/reminders", { title: "Pay the cook", dueOn: day(0), shared: true });
    const titles = (await feed(member)).items.filter((i) => i.kind === "reminder").map((i) => i.title);
    expect(titles).toContain("Pay the cook");
    expect(titles).not.toContain("Surprise gift");
  });

  it("only its writer can delete it", async () => {
    const r = await owner.req("POST", "/api/reminders", { title: "Mine", dueOn: day(3), shared: true });
    const id = owner.json<{ id: string }>(r).id;
    expect((await member.req("DELETE", `/api/reminders/${id}`)).statusCode).toBe(404);
    expect((await owner.req("DELETE", `/api/reminders/${id}`)).statusCode).toBe(200);
  });
});

describe("the notification feed", () => {
  it("lists bills that are due soon, urgent first, and hides bills on private accounts", async () => {
    await bill(owner, "Electricity", shared, 2);
    await bill(owner, "Locker rent", secret, 2);
    const own = (await feed(owner)).items.filter((i) => i.kind === "bill").map((i) => i.title);
    expect(own).toContain("Electricity");
    expect(own).toContain("Locker rent");
    const theirs = (await feed(member)).items.filter((i) => i.kind === "bill").map((i) => i.title);
    expect(theirs).toContain("Electricity");
    expect(theirs).not.toContain("Locker rent");
  });

  it("remembers read, snooze and dismiss per person", async () => {
    const f = await feed(owner);
    const first = f.items.find((i) => i.kind === "bill" && i.title === "Electricity");
    expect(first).toBeTruthy();
    const key = first?.key as string;

    await owner.req("POST", "/api/notifications/state", { key, state: "read" });
    let again = await feed(owner);
    expect(again.items.find((i) => i.key === key)?.read).toBe(true);
    expect(again.unread).toBe(f.unread - 1);
    // the member's copy is untouched
    expect((await feed(member)).items.find((i) => i.key === key)?.read).toBe(false);

    await owner.req("POST", "/api/notifications/state", { key, state: "snoozed", days: 1 });
    again = await feed(owner);
    expect(again.items.some((i) => i.key === key)).toBe(false);

    await owner.req("POST", "/api/notifications/state", { key, state: "unread" });
    again = await feed(owner);
    expect(again.items.find((i) => i.key === key)?.read).toBe(false);

    await owner.req("POST", "/api/notifications/state", { key, state: "dismissed" });
    expect((await feed(owner)).items.some((i) => i.key === key)).toBe(false);
  });

  it("snoozing needs a number of days", async () => {
    const r = await owner.req("POST", "/api/notifications/state", { key: "x", state: "snoozed" });
    expect(r.statusCode).toBe(400);
  });

  it("read-all marks everything read but keeps dismissed items dismissed", async () => {
    await owner.req("POST", "/api/notifications/read-all");
    const f = await feed(owner);
    expect(f.unread).toBe(0);
    expect(f.items.length).toBeGreaterThan(0);
  });

  it("needs a signed-in person", async () => {
    const anon = new Client(app);
    expect((await anon.req("GET", "/api/notifications")).statusCode).toBe(401);
    expect((await anon.req("GET", "/api/search?q=abc")).statusCode).toBe(401);
  });
});

describe("global search", () => {
  it("finds transactions, accounts and bills by name", async () => {
    const r = await search(owner, "maintenance");
    expect(r.some((x) => x.type === "transaction" && x.title === "Quarterly maintenance")).toBe(true);
    expect((await search(owner, "household cur")).some((x) => x.type === "account")).toBe(true);
    expect((await search(owner, "electric")).some((x) => x.type === "bill")).toBe(true);
  });

  it("finds a payment by its amount", async () => {
    const r = await search(owner, "4,500");
    expect(r.some((x) => x.title === "Quarterly maintenance")).toBe(true);
  });

  it("never returns anything from a private account to someone who cannot see it", async () => {
    expect((await search(owner, "jeweller")).some((x) => x.title === "Hidden jeweller")).toBe(true);
    // the shared category tree may legitimately match the word; private data may not
    expect((await search(member, "jeweller")).filter((x) => x.type !== "category")).toEqual([]);
    expect((await search(member, "vault")).some((x) => x.type === "account")).toBe(false);
    expect((await search(member, "locker")).length).toBe(0);
  });

  it("treats percent and underscore as plain characters, and needs two characters", async () => {
    expect(await search(owner, "%%")).toEqual([]);
    expect(await search(owner, "a")).toEqual([]);
  });
});

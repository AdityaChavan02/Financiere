import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let admin: Client;
let member: Client;
let viewer: Client;
let memberId = "";
let viewerId = "";
let ownerId = "";
let shared = ""; // household account
let secret = ""; // private account owned by the household owner
const today = new Date().toLocaleDateString("en-CA");
const month = today.slice(0, 7);

async function join(email: string, role: "admin" | "member" | "viewer") {
  const inv = await owner.req("POST", "/api/members/invitations", { email, role });
  const token = owner.json<{ path: string }>(inv).path.split("token=")[1] as string;
  const c = new Client(app);
  const r = await c.req("POST", "/api/auth/accept-invitation", {
    token,
    name: email.split("@")[0],
    password: "a perfectly long password",
  });
  expect(r.statusCode).toBe(201);
  const me = c.json<{ user: { id: string } }>(await c.req("GET", "/api/auth/me"));
  return { c, id: me.user.id };
}

async function account(c: Client, name: string, extra: Record<string, unknown> = {}, balance = "0") {
  const r = await c.req("POST", "/api/accounts", {
    name,
    kind: "bank",
    currency: "INR",
    openingBalanceMinor: balance,
    openingDate: "2026-01-01",
    ...extra,
  });
  expect(r.statusCode).toBe(201);
  return c.json<{ account: { id: string } }>(r).account.id;
}

async function tx(c: Client, accountId: string, amount: string, payee: string) {
  return c.req("POST", "/api/transactions", {
    accountId,
    postedOn: today,
    amountMinor: amount,
    payee,
    memo: "",
  });
}

const accountIds = async (c: Client) =>
  c.json<{ accounts: { id: string }[] }>(await c.req("GET", "/api/accounts")).accounts.map((a) => a.id);
const txPayees = async (c: Client) =>
  c
    .json<{ transactions: { payee: string }[] }>(await c.req("GET", "/api/transactions?limit=200"))
    .transactions.map((t) => t.payee);

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Sharing Home",
    name: "Owner",
    email: "owner@example.com",
    password: "an owner password long",
    currency: "INR",
  });
  ownerId = owner.json<{ user: { id: string } }>(await owner.req("GET", "/api/auth/me")).user.id;
  const a = await join("admin@example.com", "admin");
  admin = a.c;
  const m = await join("member@example.com", "member");
  member = m.c;
  memberId = m.id;
  const v = await join("viewer@example.com", "viewer");
  viewer = v.c;
  viewerId = v.id;

  shared = await account(owner, "Joint account", {}, "100000");
  secret = await account(owner, "Owner private", { visibility: "private" }, "500000");
  await tx(owner, shared, "-2000", "Joint groceries");
  await tx(owner, secret, "-7700", "Secret purchase");
});

afterAll(async () => {
  await close();
});

describe("private accounts", () => {
  it("are hidden from everyone but the owner, including the household admin", async () => {
    expect(await accountIds(owner)).toEqual(expect.arrayContaining([shared, secret]));
    for (const c of [admin, member, viewer]) {
      const ids = await accountIds(c);
      expect(ids).toContain(shared);
      expect(ids).not.toContain(secret);
    }
  });

  it("their transactions do not appear in lists, search or the dashboard", async () => {
    expect(await txPayees(owner)).toContain("Secret purchase");
    for (const c of [admin, member]) {
      const payees = await txPayees(c);
      expect(payees).toContain("Joint groceries");
      expect(payees).not.toContain("Secret purchase");
      const search = c.json<{ transactions: unknown[] }>(await c.req("GET", "/api/transactions?q=Secret"));
      expect(search.transactions).toHaveLength(0);
    }
    const dash = member.json<{
      cashflow: { expenseMinor: string }[];
      accounts: { id: string }[];
      netWorth: { assetsMinor: string };
      recent: { payee: string }[];
    }>(await member.req("GET", "/api/reports/dashboard"));
    expect(dash.accounts.map((a) => a.id)).not.toContain(secret);
    expect(dash.netWorth.assetsMinor).toBe("98000"); // 100000 - 2000, nothing of the private 500000
    expect(JSON.stringify(dash)).not.toContain("Secret purchase");
    const ownerDash = owner.json<{ netWorth: { assetsMinor: string } }>(
      await owner.req("GET", "/api/reports/dashboard"),
    );
    expect(ownerDash.netWorth.assetsMinor).toBe("590300");
  });

  it("do not count towards budgets for others", async () => {
    const cats = owner.json<{ categories: { id: string; name: string; kind: string }[] }>(
      await owner.req("GET", "/api/categories"),
    ).categories;
    const groceries = cats.find((c) => c.name === "Groceries") as { id: string };
    await owner.req("POST", "/api/transactions", {
      accountId: secret,
      postedOn: today,
      amountMinor: "-9000",
      payee: "Private groceries",
      memo: "",
      categoryId: groceries.id,
    });
    await owner.req("PUT", "/api/budgets", { month, categoryId: groceries.id, amountMinor: "50000" });
    const spent = async (c: Client) => {
      const b = c.json<{ lines?: { categoryId: string; spentMinor: string }[] }>(
        await c.req("GET", `/api/budgets?month=${month}`),
      );
      return b.lines?.find((l) => l.categoryId === groceries.id)?.spentMinor ?? "0";
    };
    expect(await spent(owner)).toBe("9000");
    expect(await spent(member)).toBe("0");
  });

  it("can not be reached by id, edited, or exported by someone without access", async () => {
    const t = owner.json<{ transactions: { id: string; payee: string }[] }>(
      await owner.req("GET", "/api/transactions?q=Secret"),
    ).transactions[0] as { id: string };
    expect((await member.req("PATCH", `/api/transactions/${t.id}`, { memo: "x" })).statusCode).toBe(404);
    expect((await member.req("DELETE", `/api/transactions/${t.id}`)).statusCode).toBe(404);
    expect((await member.req("GET", `/api/transactions/${t.id}/splits`)).statusCode).toBe(404);
    expect((await tx(member, secret, "-1", "Sneaky")).statusCode).toBe(400);
    expect((await member.req("PATCH", `/api/accounts/${secret}`, { name: "Mine now" })).statusCode).toBe(404);
    expect((await member.req("DELETE", `/api/accounts/${secret}`)).statusCode).toBe(404);
    expect((await member.req("GET", `/api/accounts/${secret}/valuations`)).statusCode).toBe(404);
    expect((await member.req("GET", `/api/accounts/${secret}/sharing`)).statusCode).toBe(404);

    const csv = (await member.req("GET", "/api/export/transactions.csv")).body;
    expect(csv).toContain("Joint groceries");
    expect(csv).not.toContain("Secret purchase");
    const qif = (await member.req("GET", "/api/export/transactions.qif")).body;
    expect(qif).not.toContain("Secret purchase");
    expect((await member.req("GET", "/api/export/accounts.csv")).body).not.toContain("Owner private");
  });

  it("hide goals that touch them, and a stranger can not link one", async () => {
    const g = await owner.req("POST", "/api/goals", {
      name: "Private goal",
      targetMinor: "1000000",
      accounts: [{ accountId: secret }],
    });
    expect(g.statusCode).toBe(201);
    const goalId = owner.json<{ id: string }>(g).id;
    const mine = owner.json<{ goals: { id: string }[] }>(await owner.req("GET", "/api/goals")).goals;
    expect(mine.map((x) => x.id)).toContain(goalId);
    const theirs = member.json<{ goals: { id: string }[] }>(await member.req("GET", "/api/goals")).goals;
    expect(theirs.map((x) => x.id)).not.toContain(goalId);
    expect((await member.req("GET", `/api/goals/${goalId}`)).statusCode).toBe(404);
    const link = await member.req("POST", "/api/goals", {
      name: "Peek",
      targetMinor: "1000",
      accounts: [{ accountId: secret }],
    });
    expect(link.statusCode).toBe(400);
  });

  it("only the owner may take a whole-household backup", async () => {
    const r = await admin.req("POST", "/api/export/backup", { passphrase: "a long passphrase 1" });
    expect(r.statusCode).toBe(403);
    const ok = await owner.req("POST", "/api/export/backup", { passphrase: "a long passphrase 1" });
    expect(ok.statusCode).toBe(200);
  });
});

describe("sharing an account", () => {
  it("lets the owner share it as read-only, and the person sees it everywhere", async () => {
    const put = await owner.req("PUT", `/api/accounts/${secret}/sharing`, {
      visibility: "private",
      shares: [{ userId: memberId, permission: "read" }],
    });
    expect(put.statusCode).toBe(200);
    const s = owner.json<{ shares: { userId: string; permission: string }[]; canManage: boolean }>(put);
    expect(s.shares).toEqual([expect.objectContaining({ userId: memberId, permission: "read" })]);

    expect(await accountIds(member)).toContain(secret);
    expect(await txPayees(member)).toContain("Secret purchase");
    const dash = member.json<{ netWorth: { assetsMinor: string } }>(
      await member.req("GET", "/api/reports/dashboard"),
    );
    expect(dash.netWorth.assetsMinor).toBe("581300"); // now includes the shared account (500000 - 7700 - 9000)
    // still hidden from the others
    expect(await accountIds(admin)).not.toContain(secret);
    expect(await accountIds(viewer)).not.toContain(secret);
  });

  it("read-only means no changes", async () => {
    expect((await tx(member, secret, "-5", "Not allowed")).statusCode).toBe(400);
    const t = owner.json<{ transactions: { id: string }[] }>(
      await owner.req("GET", "/api/transactions?q=Secret"),
    ).transactions[0] as { id: string };
    expect((await member.req("PATCH", `/api/transactions/${t.id}`, { memo: "no" })).statusCode).toBe(404);
    expect(
      (await member.req("PUT", `/api/accounts/${secret}/sharing`, { visibility: "household" })).statusCode,
    ).toBe(403);
    expect((await member.req("PATCH", `/api/accounts/${secret}`, { name: "Renamed" })).statusCode).toBe(404);
    const detail = member.json<{ canManage: boolean }>(
      await member.req("GET", `/api/accounts/${secret}/sharing`),
    );
    expect(detail.canManage).toBe(false);
  });

  it("can allow changes to its data, but not to its settings", async () => {
    await owner.req("PUT", `/api/accounts/${secret}/sharing`, {
      visibility: "private",
      shares: [{ userId: memberId, permission: "edit" }],
    });
    expect((await tx(member, secret, "-5", "Allowed now")).statusCode).toBe(201);
    expect((await member.req("PATCH", `/api/accounts/${secret}`, { name: "Renamed" })).statusCode).toBe(404);
    const list = member.json<{ accounts: { id: string; canEdit: boolean }[] }>(
      await member.req("GET", "/api/accounts"),
    ).accounts;
    expect(list.find((a) => a.id === secret)?.canEdit).toBe(true);
  });

  it("a transfer needs both accounts to be changeable", async () => {
    // viewer role can never write, whatever the share says
    await owner.req("PUT", `/api/accounts/${secret}/sharing`, {
      visibility: "private",
      shares: [
        { userId: memberId, permission: "edit" },
        { userId: viewerId, permission: "edit" },
      ],
    });
    expect((await tx(viewer, secret, "-1", "Viewer write")).statusCode).toBe(403);
    expect(
      (
        await admin.req("POST", "/api/transactions/transfers", {
          fromAccountId: shared,
          toAccountId: secret,
          postedOn: today,
          amountMinor: "100",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await member.req("POST", "/api/transactions/transfers", {
          fromAccountId: shared,
          toAccountId: secret,
          postedOn: today,
          amountMinor: "100",
        })
      ).statusCode,
    ).toBe(201);
  });

  it("only people in the household can be added, and the owner is not a share", async () => {
    const stranger = await owner.req("PUT", `/api/accounts/${secret}/sharing`, {
      visibility: "private",
      shares: [{ userId: "00000000-0000-4000-8000-000000000000", permission: "read" }],
    });
    expect(stranger.statusCode).toBe(400);
    const self = await owner.req("PUT", `/api/accounts/${secret}/sharing`, {
      visibility: "private",
      shares: [{ userId: ownerId, permission: "read" }],
    });
    expect(self.statusCode).toBe(400);
  });

  it("making it a household account again clears the shares", async () => {
    const put = await owner.req("PUT", `/api/accounts/${secret}/sharing`, { visibility: "household" });
    expect(put.statusCode).toBe(200);
    expect(owner.json<{ shares: unknown[] }>(put).shares).toHaveLength(0);
    expect(await accountIds(admin)).toContain(secret);
    const rows = await app.pool.query("SELECT 1 FROM account_shares WHERE account_id = $1", [secret]);
    expect(rows.rowCount).toBe(0);
  });

  it("an account with no owner can be claimed by the household owner or an admin, not a member", async () => {
    const legacy = await account(owner, "Legacy", {});
    await app.pool.query("UPDATE accounts SET owner_user_id = NULL WHERE id = $1", [legacy]);
    expect(
      (await member.req("PUT", `/api/accounts/${legacy}/sharing`, { visibility: "private" })).statusCode,
    ).toBe(403);
    expect(
      (await admin.req("PUT", `/api/accounts/${legacy}/sharing`, { visibility: "private" })).statusCode,
    ).toBe(200);
    expect(await accountIds(owner)).not.toContain(legacy); // the claimer now owns a private account
  });
});

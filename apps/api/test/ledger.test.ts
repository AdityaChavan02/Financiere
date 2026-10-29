import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let viewer: Client;
const ymd = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Ledger Home",
    name: "Owner",
    email: "owner@example.com",
    password: "an owner password long",
    currency: "INR",
  });
  const inv = await owner.req("POST", "/api/members/invitations", { email: "v@example.com", role: "viewer" });
  const token = owner.json<{ path: string }>(inv).path.split("token=")[1] as string;
  viewer = new Client(app);
  await viewer.req("POST", "/api/auth/accept-invitation", {
    token,
    name: "Vik",
    password: "a perfectly long password",
  });
});

afterAll(async () => {
  await close();
});

describe("holdings", () => {
  it("values by quantity times the latest daily rate, and one rate revalues every holding with that key", async () => {
    const mk = async (name: string, quantity: number, extra: Record<string, unknown> = {}) => {
      const r = await owner.req("POST", "/api/ledger/holdings", {
        name,
        kind: "gold",
        quantity,
        unit: "g",
        rateKey: "gold-24k",
        purchaseMinor: "5000000",
        ...extra,
      });
      expect(r.statusCode).toBe(201);
    };
    await mk("Wedding necklace", 10);
    await mk("Coins", 2.5);
    await mk("Old chain", 4, { status: "sold", soldMinor: "2500000" });

    const r = await owner.req("PUT", "/api/ledger/holding-rates", {
      rateKey: "gold-24k",
      rateMinor: "700000", // 7,000.00 per gram
      onDate: ymd(-1),
    });
    expect(r.statusCode).toBe(200);

    let list = owner.json<{
      holdings: { name: string; valueMinor: string | null; quantity: number }[];
      totals: { valueMinor: string; costMinor: string; gainMinor: string };
    }>(await owner.req("GET", "/api/ledger/holdings"));
    const necklace = list.holdings.find((h) => h.name === "Wedding necklace");
    expect(necklace?.valueMinor).toBe("7000000"); // 10 g x 7,000.00
    expect(list.holdings.find((h) => h.name === "Coins")?.valueMinor).toBe("1750000"); // 2.5 g
    // a sold item is not part of what the household holds
    expect(list.totals.valueMinor).toBe("8750000");
    expect(list.totals.costMinor).toBe("10000000");
    expect(list.totals.gainMinor).toBe("-1250000");

    // a newer rate wins
    await owner.req("PUT", "/api/ledger/holding-rates", { rateKey: "gold-24k", rateMinor: "800000" });
    list = owner.json(await owner.req("GET", "/api/ledger/holdings"));
    expect(list.totals.valueMinor).toBe("10000000");
  });

  it("changing one field leaves the others alone", async () => {
    const list = owner.json<{ holdings: { id: string; name: string; rateKey: string }[] }>(
      await owner.req("GET", "/api/ledger/holdings"),
    );
    const coins = list.holdings.find((h) => h.name === "Coins");
    const r = await owner.req("PATCH", `/api/ledger/holdings/${coins?.id}`, {
      status: "pledged",
      statusNote: "Pledged to the bank",
    });
    expect(r.statusCode).toBe(200);
    const after = owner.json<{
      holdings: { name: string; status: string; rateKey: string; quantity: number; unit: string }[];
    }>(await owner.req("GET", "/api/ledger/holdings"));
    const c = after.holdings.find((h) => h.name === "Coins");
    expect(c?.status).toBe("pledged");
    expect(c?.rateKey).toBe("gold-24k");
    expect(c?.quantity).toBe(2.5);
    expect(c?.unit).toBe("g");
  });
});

describe("policies", () => {
  it("adds up what the household pays a year and what it is covered for", async () => {
    await owner.req("POST", "/api/ledger/policies", {
      name: "Family floater",
      insurer: "Care",
      kind: "health",
      coverMinor: "50000000",
      premiumMinor: "2500000",
      frequency: "annual",
      nextDueOn: ymd(10),
    });
    await owner.req("POST", "/api/ledger/policies", {
      name: "Term plan",
      kind: "term",
      coverMinor: "100000000",
      premiumMinor: "100000",
      frequency: "monthly",
      nextDueOn: ymd(3),
    });
    await owner.req("POST", "/api/ledger/policies", {
      name: "Old car",
      kind: "vehicle",
      premiumMinor: "900000",
      frequency: "annual",
      status: "lapsed",
    });
    const r = owner.json<{ totals: { annualPremiumMinor: string; coverMinor: string }; policies: unknown[] }>(
      await owner.req("GET", "/api/ledger/policies"),
    );
    expect(r.policies).toHaveLength(3);
    expect(r.totals.annualPremiumMinor).toBe(String(2500000 + 100000 * 12)); // lapsed one is not counted
    expect(r.totals.coverMinor).toBe("150000000");
  });

  it("premiums coming due appear in alerts", async () => {
    const feed = owner.json<{ items: { kind: string; title: string }[] }>(
      await owner.req("GET", "/api/notifications"),
    );
    // a premium is alerted as a policy weeks ahead, and as a bill once its payment is near (never both for one date)
    const titles = feed.items.filter((i) => i.kind === "policy" || i.kind === "bill").map((i) => i.title);
    expect(titles.filter((t) => t === "Term plan premium")).toHaveLength(1);
    expect(titles.filter((t) => t === "Family floater premium")).toHaveLength(1);
  });
});

describe("sinking funds", () => {
  it("tracks what is saved and what is needed each month, and refuses to over-withdraw", async () => {
    const r = await owner.req("POST", "/api/ledger/sinking-funds", {
      name: "School fees",
      targetMinor: "1200000",
      targetOn: ymd(190),
    });
    const id = owner.json<{ id: string }>(r).id;
    expect(
      (await owner.req("POST", `/api/ledger/sinking-funds/${id}/contributions`, { amountMinor: "300000" }))
        .statusCode,
    ).toBe(201);
    const get = async () =>
      owner
        .json<{
          funds: {
            name: string;
            savedMinor: string;
            remainingMinor: string;
            percent: number;
            monthlyNeededMinor: string | null;
          }[];
        }>(await owner.req("GET", "/api/ledger/sinking-funds"))
        .funds.find((f) => f.name === "School fees");
    const f = await get();
    expect(f?.savedMinor).toBe("300000");
    expect(f?.remainingMinor).toBe("900000");
    expect(f?.percent).toBe(25);
    expect(BigInt(f?.monthlyNeededMinor ?? "0")).toBeGreaterThan(0n);
    const over = await owner.req("POST", `/api/ledger/sinking-funds/${id}/contributions`, {
      amountMinor: "-400000",
    });
    expect(over.statusCode).toBe(400);
    expect((await get())?.savedMinor).toBe("300000");
  });
});

describe("pending money", () => {
  it("settles in parts, closes itself when paid in full, and is counted on the home screen", async () => {
    const r = await owner.req("POST", "/api/ledger/pending", {
      direction: "receivable",
      counterparty: "Ravi",
      description: "Loan for the deposit",
      amountMinor: "1000000",
      dueOn: ymd(-2),
    });
    const id = owner.json<{ id: string }>(r).id;
    await owner.req("POST", "/api/ledger/pending", {
      direction: "payable",
      counterparty: "Plumber",
      amountMinor: "250000",
      dueOn: ymd(20),
    });

    let home = owner.json<{ pending: { receivableMinor: string; payableMinor: string; overdue: number } }>(
      await owner.req("GET", "/api/home"),
    );
    expect(home.pending.receivableMinor).toBe("1000000");
    expect(home.pending.payableMinor).toBe("250000");
    expect(home.pending.overdue).toBe(1);

    expect(
      (await owner.req("POST", `/api/ledger/pending/${id}/settle`, { amountMinor: "400000" })).statusCode,
    ).toBe(200);
    expect(
      (await owner.req("POST", `/api/ledger/pending/${id}/settle`, { amountMinor: "700000" })).statusCode,
    ).toBe(400);
    home = owner.json(await owner.req("GET", "/api/home"));
    expect(home.pending.receivableMinor).toBe("600000");

    await owner.req("POST", `/api/ledger/pending/${id}/settle`, { amountMinor: "600000" });
    const list = owner.json<{ items: { id: string; status: string; outstandingMinor: string }[] }>(
      await owner.req("GET", "/api/ledger/pending"),
    );
    const item = list.items.find((i) => i.id === id);
    expect(item?.status).toBe("settled");
    expect(item?.outstandingMinor).toBe("0");
    expect(
      (await owner.req("POST", `/api/ledger/pending/${id}/settle`, { amountMinor: "100" })).statusCode,
    ).toBe(400);
  });

  it("an overdue amount owed to you shows up in alerts", async () => {
    await owner.req("POST", "/api/ledger/pending", {
      direction: "receivable",
      counterparty: "Meera",
      amountMinor: "50000",
      dueOn: ymd(-1),
    });
    const feed = owner.json<{ items: { kind: string; title: string; severity: string }[] }>(
      await owner.req("GET", "/api/notifications"),
    );
    const it = feed.items.find((i) => i.kind === "pending" && i.title.includes("Meera"));
    expect(it?.severity).toBe("urgent");
  });
});

describe("properties", () => {
  it("records who pays what and rolls it up to a yearly figure", async () => {
    const r = await owner.req("POST", "/api/ledger/properties", {
      name: "Flat in Pune",
      kind: "home",
      address: "Baner",
      valueMinor: "900000000",
    });
    const id = owner.json<{ id: string }>(r).id;
    await owner.req("POST", `/api/ledger/properties/${id}/costs`, {
      label: "Society maintenance",
      amountMinor: "400000",
      frequency: "monthly",
    });
    await owner.req("POST", `/api/ledger/properties/${id}/costs`, {
      label: "Property tax",
      amountMinor: "2400000",
      frequency: "annual",
    });
    await owner.req("POST", `/api/ledger/properties/${id}/costs`, {
      label: "Rent from tenant",
      amountMinor: "3000000",
      frequency: "monthly",
      direction: "receive",
    });
    const p = owner
      .json<{
        properties: { id: string; yearlyCostMinor: string; yearlyIncomeMinor: string; costs: unknown[] }[];
      }>(await owner.req("GET", "/api/ledger/properties"))
      .properties.find((x) => x.id === id);
    expect(p?.costs).toHaveLength(3);
    expect(p?.yearlyCostMinor).toBe(String(400000 * 12 + 2400000));
    expect(p?.yearlyIncomeMinor).toBe(String(3000000 * 12));
  });

  it("a person who is not in this household cannot be attached", async () => {
    const r = await owner.req("POST", "/api/ledger/properties", {
      name: "Hijack",
      personId: "00000000-0000-4000-8000-000000000000",
    });
    expect(r.statusCode).toBe(400);
  });
});

describe("access", () => {
  it("viewers can read everything but change nothing", async () => {
    for (const path of ["properties", "holdings", "policies", "sinking-funds", "pending"]) {
      expect((await viewer.req("GET", `/api/ledger/${path}`)).statusCode).toBe(200);
    }
    expect((await viewer.req("POST", "/api/ledger/policies", { name: "Nope" })).statusCode).toBe(403);
    expect(
      (await viewer.req("PUT", "/api/ledger/holding-rates", { rateKey: "gold-24k", rateMinor: "1" }))
        .statusCode,
    ).toBe(403);
  });

  it("is listed in the action catalogue for the assistant", async () => {
    const r = owner.json<{ actions: { name: string; riskClass: string }[] }>(
      await owner.req("GET", "/api/actions"),
    );
    const byName = new Map(r.actions.map((a) => [a.name, a]));
    expect(byName.get("holding.list")?.riskClass).toBe("low");
    expect(byName.get("policy.create")?.riskClass).toBe("medium");
    expect(byName.get("pending.settle")?.riskClass).toBe("medium");
  });
});

describe("backup", () => {
  it("includes the new tables so a restore brings everything back", async () => {
    const { TABLES } = await import("../src/backup-service.js");
    const names = TABLES.map((t) => t.name);
    for (const n of ["properties", "holdings", "policies", "sinking_funds", "pending_items", "reminders", "account_details"])
      expect(names).toContain(n);
  });
});

describe("review fixes", () => {
  it("rejects a quantity too small to store instead of failing in the database", async () => {
    const r = await owner.req("POST", "/api/ledger/holdings", { name: "Dust", quantity: 0.0004 });
    expect(r.statusCode).toBe(400);
  });

  it("does not add a foreign-currency policy into household totals", async () => {
    const before = owner.json<{ totals: { annualPremiumMinor: string } }>(
      await owner.req("GET", "/api/ledger/policies"),
    ).totals.annualPremiumMinor;
    await owner.req("POST", "/api/ledger/policies", {
      name: "US travel",
      currency: "USD",
      premiumMinor: "99900",
      frequency: "annual",
    });
    const after = owner.json<{ totals: { annualPremiumMinor: string } }>(
      await owner.req("GET", "/api/ledger/policies"),
    ).totals.annualPremiumMinor;
    expect(after).toBe(before);
  });

  it("two simultaneous withdrawals cannot overdraw a fund", async () => {
    const r = await owner.req("POST", "/api/ledger/sinking-funds", { name: "Race", targetMinor: "900000" });
    const id = owner.json<{ id: string }>(r).id;
    await owner.req("POST", `/api/ledger/sinking-funds/${id}/contributions`, { amountMinor: "300000" });
    const out = await Promise.all([
      owner.req("POST", `/api/ledger/sinking-funds/${id}/contributions`, { amountMinor: "-200000" }),
      owner.req("POST", `/api/ledger/sinking-funds/${id}/contributions`, { amountMinor: "-200000" }),
    ]);
    expect(out.map((o) => o.statusCode).sort()).toEqual([201, 400]);
    const fund = owner
      .json<{ funds: { id: string; savedMinor: string }[] }>(
        await owner.req("GET", "/api/ledger/sinking-funds"),
      )
      .funds.find((f) => f.id === id);
    expect(fund?.savedMinor).toBe("100000");
  });
});

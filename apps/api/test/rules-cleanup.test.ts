import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyRules, type EngineRule, type TxFacts } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

const migrationsDir = fileURLToPath(new URL("../migrations", import.meta.url));
const facts = (payee: string, extra: Partial<TxFacts> = {}): TxFacts => ({
  payee,
  memo: "",
  notes: "",
  amountMinor: -10000n,
  isTransfer: false,
  kind: "standard",
  merchantId: null,
  categoryId: null,
  tagIds: [],
  accountId: "a",
  postedOn: "2026-04-01",
  ...extra,
});
const asEngine = (r: { id: string; conditions: unknown; actions: unknown }): EngineRule => ({
  id: r.id,
  name: "",
  active: true,
  conditions: r.conditions as EngineRule["conditions"],
  actions: r.actions as EngineRule["actions"],
  stopProcessing: false,
  effectiveDate: null,
});

describe("migration 037 tidies old rules without changing what they match", () => {
  it("clears the one-line columns, turns pattern rules into plain words and flags them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "financiere-mig-"));
    try {
      mkdirSync(dir, { recursive: true });
      for (const f of readdirSync(migrationsDir).filter((n) => n < "037"))
        copyFileSync(join(migrationsDir, f), join(dir, f));
      const desktop = new URL("../../desktop/engine/memory-db.ts", import.meta.url).href;
      const { memoryDatabase } = (await import(desktop)) as {
        memoryDatabase: (d: string) => Promise<{
          exec: (s: string) => Promise<unknown>;
          query: <T>(s: string, p?: unknown[]) => Promise<{ rows: T[] }>;
          close: () => Promise<void>;
        }>;
      };
      const db = await memoryDatabase(dir);
      const h = (await db.query<{ id: string }>("INSERT INTO households (name) VALUES ('Old') RETURNING id"))
        .rows[0]?.id as string;
      const cat = (
        await db.query<{ id: string }>(
          "INSERT INTO categories (household_id, name, kind) VALUES ($1,'Food','expense') RETURNING id",
          [h],
        )
      ).rows[0]?.id as string;
      const rule = async (conditions: unknown, legacy: boolean) =>
        (
          await db.query<{ id: string }>(
            `INSERT INTO rules (household_id, name, field, op, value, category_id, conditions, actions)
             VALUES ($1,'r',$2,$3,$4,$5,$6::jsonb,$7::jsonb) RETURNING id`,
            [
              h,
              legacy ? "payee" : null,
              legacy ? "contains" : null,
              legacy ? "swiggy" : null,
              legacy ? cat : null,
              JSON.stringify(conditions),
              JSON.stringify([{ type: "set_category", categoryId: cat }]),
            ],
          )
        ).rows[0]?.id as string;
      const item = (op: string, value: string) => ({
        match: "all",
        items: [{ field: "payee", op, value }],
      });
      const plain = await rule(item("contains", "swiggy"), true);
      const full = await rule(item("starts_with", "upi"), false);
      const alt = await rule(item("regex", "swiggy|zomato"), false);
      const single = await rule(item("regex", "^bigbasket.*$"), false);
      const hopeless = await rule(item("regex", "^.*$"), false);

      const before = (
        await db.query<{ id: string; conditions: unknown; actions: unknown }>(
          "SELECT id, conditions, actions FROM rules",
        )
      ).rows;
      const payees = ["UPI-SWIGGY-1", "swiggy order", "ZOMATO", "bigbasket", "random", "COCA COLA"];
      const matches = (rules: typeof before, id: string) => {
        const r = rules.find((x) => x.id === id);
        return payees.map((p) => (r ? applyRules([asEngine(r)], facts(p)).matched.length > 0 : false));
      };
      const plainBefore = matches(before, plain);
      const fullBefore = matches(before, full);

      await db.exec(readFileSync(join(migrationsDir, "037_category_loop_and_rule_cleanup.sql"), "utf8"));

      const after = (
        await db.query<{
          id: string;
          field: string | null;
          op: string | null;
          value: string | null;
          category_id: string | null;
          conditions: unknown;
          actions: unknown;
          active: boolean;
          review_note: string;
        }>("SELECT id, field, op, value, category_id, conditions, actions, active, review_note FROM rules")
      ).rows;
      for (const r of after)
        expect([r.field, r.op, r.value, r.category_id]).toEqual([null, null, null, null]);

      // the rules that were not patterns match exactly what they matched before
      expect(matches(after, plain)).toEqual(plainBefore);
      expect(matches(after, full)).toEqual(fullBefore);
      expect(after.find((r) => r.id === plain)?.review_note).toBe("");

      // a pattern with alternatives becomes "any of these words"; a single one becomes "contains"
      expect(matches(after, alt)).toEqual([true, true, true, false, false, false]);
      expect(matches(after, single)).toEqual([false, false, false, true, false, false]);
      expect(after.find((r) => r.id === alt)?.review_note).toMatch(/pattern/);
      // one with no usable words is switched off and flagged, never left matching everything
      const dead = after.find((r) => r.id === hopeless);
      expect(dead?.active).toBe(false);
      expect(dead?.review_note).toMatch(/pattern/);
      await db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("rules: one stored shape, whole words, saving-not-spending", () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;
  let c: Client;
  let acct = "";
  const today = new Date().toLocaleDateString("en-CA");

  beforeAll(async () => {
    const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
    app = f.app;
    close = f.close;
    c = new Client(app);
    await c.req("POST", "/api/auth/register", {
      householdName: "Rules",
      name: "Owner",
      email: "rules@example.com",
      password: "a long rules password",
      currency: "INR",
    });
    acct = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name: "Main",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "10000000",
        openingDate: "2025-01-01",
      }),
    ).account.id;
  });
  afterAll(async () => close());

  const category = async (name: string) =>
    c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind: "expense", parentId: null }))
      .id;
  const tx = async (payee: string, amountMinor = "-30000") =>
    c.json<{ transaction: { id: string } }>(
      await c.req("POST", "/api/transactions", { accountId: acct, postedOn: today, amountMinor, payee }),
    ).transaction.id;

  it("a one-line rule is stored once, as its condition and action, and still reads back as one line", async () => {
    const cat = await category("Cleanup: food");
    const r = await c.req("POST", "/api/rules", {
      field: "payee",
      op: "has_word",
      value: "swiggy",
      categoryId: cat,
    });
    expect(r.statusCode).toBe(201);
    const id = c.json<{ id: string }>(r).id;
    const stored = await app.pool.query(
      "SELECT field, op, value, category_id, conditions, actions FROM rules WHERE id = $1",
      [id],
    );
    expect(stored.rows[0]).toMatchObject({ field: null, op: null, value: null, category_id: null });
    const listed = c
      .json<{ rules: { id: string; field: string; op: string; value: string; categoryId: string }[] }>(
        await c.req("GET", "/api/rules"),
      )
      .rules.find((x) => x.id === id);
    expect(listed).toMatchObject({ field: "payee", op: "has_word", value: "swiggy", categoryId: cat });
  }, 60_000);

  it("pattern rules are refused", async () => {
    const cat = await category("Cleanup: patterns");
    const r = await c.req("POST", "/api/rules", {
      field: "payee",
      op: "regex",
      value: "a|b",
      categoryId: cat,
    });
    expect(r.statusCode).toBe(400);
    const full = await c.req("POST", "/api/rules", {
      conditions: { match: "all", items: [{ field: "payee", op: "regex", value: "a|b" }] },
      actions: [{ type: "set_category", categoryId: cat }],
    });
    expect(full.statusCode).toBe(400);
  }, 60_000);

  it("whole words: 'ola' does not catch 'coca cola', 'swiggy' catches the bank's long wording", async () => {
    const cat = await category("Cleanup: cabs");
    const cola = await tx("COCA COLA");
    const ola = await tx("UPI-OLA-ola@icici-123456-RIDE");
    const rule = await c.req("POST", "/api/rules", {
      field: "payee",
      op: "has_word",
      value: "ola",
      categoryId: cat,
    });
    const ruleId = c.json<{ id: string }>(rule).id;
    await c.req("POST", `/api/rules/${ruleId}/run`, {});
    const cats = await app.pool.query<{ id: string; category_id: string | null }>(
      "SELECT id, category_id FROM transactions WHERE id = ANY($1::uuid[])",
      [[cola, ola]],
    );
    const by = new Map(cats.rows.map((x) => [x.id, x.category_id]));
    expect(by.get(cola)).toBeNull();
    expect(by.get(ola)).toBe(cat);
  }, 60_000);

  it("a rule can mark a SIP as saving, not spending", async () => {
    const mf = await category("Cleanup: mutual funds");
    const sip = await tx("NACH-DR-GROWW SIP INSTALMENT", "-500000");
    const r = await c.req("POST", "/api/rules", {
      conditions: { match: "all", items: [{ field: "payee", op: "has_word", value: "sip" }] },
      actions: [
        { type: "set_category", categoryId: mf },
        { type: "set_kind", kind: "investment_contribution" },
      ],
    });
    expect(r.statusCode).toBe(201);
    await c.req("POST", `/api/rules/${c.json<{ id: string }>(r).id}/run`, {});
    const row = await app.pool.query<{ kind: string; category_id: string }>(
      "SELECT kind, category_id FROM transactions WHERE id = $1",
      [sip],
    );
    expect(row.rows[0]).toMatchObject({ kind: "investment_contribution", category_id: mf });
  }, 60_000);

  it("a draft rule shows what it would catch, including other payees, before it is saved", async () => {
    await tx("AMAZON PRIME VIDEO");
    await tx("AMAZON PAY INDIA");
    await tx("FLIPKART");
    const cat = await category("Cleanup: shopping");
    const preview = c.json<{ matched: number; payees: { payee: string; count: number }[] }>(
      await c.req("POST", "/api/rules/preview-draft", {
        conditions: { match: "all", items: [{ field: "payee", op: "contains", value: "amazon" }] },
        actions: [{ type: "set_category", categoryId: cat }],
      }),
    );
    expect(preview.matched).toBe(2);
    expect(preview.payees.map((p) => p.payee).sort()).toEqual(["AMAZON PAY INDIA", "AMAZON PRIME VIDEO"]);
    const after = await app.pool.query("SELECT 1 FROM rules WHERE name = 'draft'");
    expect(after.rowCount).toBe(0);
  }, 60_000);
});

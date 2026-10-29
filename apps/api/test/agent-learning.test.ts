import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IntentModel } from "../src/agent/intent-model.js";
import { Client, freshApp } from "./helpers.js";

/** Similar text gives a similar vector; the same text gives the same one (hashed character triples). */
const vector = (t: string) => {
  const v = new Array<number>(256).fill(0);
  const s = ` ${t.toLowerCase()} `;
  for (let i = 0; i + 3 <= s.length; i++) {
    let h = 7;
    for (const ch of s.slice(i, i + 3)) h = (h * 31 + ch.charCodeAt(0)) % 256;
    v[h] = (v[h] as number) + 1;
  }
  return v;
};
const ranks: Record<string, { intent: string; p: number }[]> = {
  "zork the blarf quibble": [{ intent: "upcoming_bills", p: 0.45 }, { intent: "bills_summary", p: 0.4 }, { intent: "none", p: 0.05 }],
  "wibble glorp snarf": [{ intent: "net_worth", p: 0.45 }, { intent: "left_to_spend", p: 0.4 }, { intent: "none", p: 0.05 }],
};
const stub: IntentModel = {
  bar: 0.6,
  floor: 0.2,
  rank: async (t) => ranks[t.trim().toLowerCase()] ?? [{ intent: "none", p: 0.9 }],
  embed: async (t) => vector(t),
};

describe("did you mean, and what Warren learns", () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;
  let c: Client;
  type Turn = { reply: string; proposals: unknown[]; commands: { type: string; options?: { intent: string; label: string }[] }[] };
  const ask = async (message: string, forceIntent?: string) => c.json<Turn>(await c.req("POST", "/api/agent/messages", { message, ...(forceIntent ? { forceIntent } : {}) }));

  beforeAll(async () => {
    ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }, { intentModel: stub }));
    c = new Client(app);
    await c.req("POST", "/api/auth/register", { householdName: "Learning", name: "Owner", email: "learn@example.com", password: "a long test password", currency: "INR" });
  });
  afterAll(async () => close());

  it("asks between the two readings with two choices when it is unsure, and does nothing yet", async () => {
    const r = await ask("zork the blarf quibble");
    expect(r.reply).toMatch(/Did you mean/);
    const choices = r.commands.find((x) => x.type === "choices");
    expect(choices?.options?.map((o) => o.intent).sort()).toEqual(["bills_summary", "upcoming_bills"]);
    expect(r.proposals).toHaveLength(0);
  });

  it("answers as the tapped meaning, and remembers that wording for this household", async () => {
    const r = await ask("zork the blarf quibble", "upcoming_bills");
    expect(r.reply).not.toMatch(/Did you mean/);
    const learned = c.json<{ learned: { id: string; text: string; intent: string }[] }>(await c.req("GET", "/api/agent/learned")).learned;
    expect(learned).toHaveLength(1);
    expect(learned[0]).toMatchObject({ text: "zork the blarf quibble", intent: "upcoming_bills" });
    // the same words are now understood without asking
    const again = await ask("zork the blarf quibble");
    expect(again.reply).not.toMatch(/Did you mean/);
    expect(again.commands.find((x) => x.type === "choices")).toBeUndefined();
  });

  it("does not let one learned sentence change what a different sentence means", async () => {
    const r = await ask("wibble glorp snarf");
    expect(r.reply).toMatch(/Did you mean/);
  });

  it("keeps what it learned sealed in the database, and forgets on request", async () => {
    const raw = await app.pool.query("SELECT text_enc FROM household_intent_examples");
    expect(raw.rows).toHaveLength(1);
    expect(raw.rows[0].text_enc).not.toContain("blarf");
    const id = c.json<{ learned: { id: string }[] }>(await c.req("GET", "/api/agent/learned")).learned[0]?.id;
    await c.req("DELETE", `/api/agent/learned/${id}`);
    expect(c.json<{ learned: unknown[] }>(await c.req("GET", "/api/agent/learned")).learned).toHaveLength(0);
    expect((await ask("zork the blarf quibble")).reply).toMatch(/Did you mean/);
  });

  it("forgets everything at once, and refuses an intent the model does not have", async () => {
    await ask("zork the blarf quibble", "bills_summary");
    await c.req("DELETE", "/api/agent/learned");
    expect(c.json<{ learned: unknown[] }>(await c.req("GET", "/api/agent/learned")).learned).toHaveLength(0);
    const r = await ask("zork the blarf quibble", "drop_all_tables");
    expect(r.reply).toMatch(/Did you mean/); // an unknown forced intent is ignored, the sentence is read normally
    expect(c.json<{ learned: unknown[] }>(await c.req("GET", "/api/agent/learned")).learned).toHaveLength(0);
  });
});

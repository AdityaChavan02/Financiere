import { existsSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import head from "../src/agent/intent-head.json" with { type: "json" };
import { decide, intentModel, loadIntentModel, rankVector } from "../src/agent/intent-model.js";
import { Client, freshApp } from "./helpers.js";

const MODELS = process.env.TEST_SPEECH_MODELS ?? "C:/Users/Aditya/Desktop/Financiere-models";
const classes = head.classes as string[];
const W = head.W as number[][];

/** A stand-in encoder: a known sentence becomes the direction the trained layer points to for that intent. */
const vectorFor = (intent: string, strength = 6) => (W[classes.indexOf(intent)] as number[]).map((x) => x * strength);
const known: Record<string, string> = {
  "मेरे आने वाले बिल दिखाओ": "upcoming_bills",
  "meri total sampatti kitni hai": "net_worth",
  "khane pe mahine ka 8000 se zyada nahi": "set_budget",
  "play some music": "none",
};
const stub = intentModel(async (t) => (known[t] ? vectorFor(known[t] as string) : new Array(384).fill(0)));

describe("the decision logic", () => {
  it("ranks the intent the vector points to first, most likely first", () => {
    const r = rankVector(vectorFor("net_worth"));
    expect(r[0]?.intent).toBe("net_worth");
    expect(r[0]?.p).toBeGreaterThan(r[1]?.p ?? 1);
    expect(r).toHaveLength(3);
  });

  it("trusts a confident intent, asks between two close ones, and says nothing otherwise", () => {
    const m = { bar: 0.9, floor: 0.2 } as never;
    expect(decide(m, [{ intent: "net_worth", p: 0.95 }])).toEqual({ kind: "act", intent: "net_worth" });
    expect(decide(m, [{ intent: "set_budget", p: 0.5 }, { intent: "add_bill", p: 0.4 }])).toEqual({ kind: "ask", options: ["set_budget", "add_bill"] });
    expect(decide(m, [{ intent: "set_budget", p: 0.5 }, { intent: "none", p: 0.4 }])).toEqual({ kind: "unknown" });
    expect(decide(m, [{ intent: "set_budget", p: 0.3 }, { intent: "add_bill", p: 0.1 }])).toEqual({ kind: "unknown" });
    expect(decide(m, [{ intent: "none", p: 0.99 }])).toEqual({ kind: "unknown" });
  });

  it("never throws: an encoder that fails ranks as none", async () => {
    const broken = intentModel(async () => {
      throw new Error("model gone");
    });
    expect((await broken.rank("anything"))[0]?.intent).toBe("none");
  });

  it("is off, not broken, when the model files are absent", () => {
    expect(loadIntentModel("")).toBeNull();
    expect(loadIntentModel("C:/no/such/folder")).toBeNull();
  });
});

describe("the assistant with the decision model", () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;
  let c: Client;
  const ask = async (message: string) => c.json<{ reply: string; proposals: unknown[] }>(await c.req("POST", "/api/agent/messages", { message }));

  beforeAll(async () => {
    ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }, { intentModel: stub }));
    c = new Client(app);
    await c.req("POST", "/api/auth/register", { householdName: "Decide", name: "Owner", email: "decide@example.com", password: "a long test password", currency: "INR" });
  });
  afterAll(async () => close());

  it("answers a Hindi question the English rules cannot read", async () => {
    const r = await ask("मेरे आने वाले बिल दिखाओ");
    expect(r.reply).not.toMatch(/I can answer questions like these/);
    expect(r.proposals).toHaveLength(0);
  });

  it("names back an intent it cannot run, and never prepares a change from it", async () => {
    const r = await ask("khane pe mahine ka 8000 se zyada nahi");
    expect(r.reply).toMatch(/setting a budget/);
    expect(r.reply).toMatch(/cannot do that from here/);
    expect(r.proposals).toHaveLength(0);
  });

  it("falls back to the help list for what is not ours or not understood", async () => {
    expect((await ask("play some music")).reply).toMatch(/I can answer questions like these/);
    expect((await ask("zxqv blorp")).reply).toMatch(/I can answer questions like these/);
  });

  it("leaves what the rules already understand alone", async () => {
    const r = await ask("Add 450 for groceries");
    expect(r.reply).not.toMatch(/cannot do that from here/);
  });
});

describe.skipIf(!existsSync(`${MODELS}/Xenova/multilingual-e5-small/onnx/model_quantized.onnx`))("the real model", () => {
  it("reads sentences in four languages and hands the unsure ones back", async () => {
    const m = loadIntentModel(MODELS);
    expect(m).not.toBeNull();
    const top = async (t: string) => (await (m as NonNullable<typeof m>).rank(t))[0];
    expect((await top("what is my net worth"))?.intent).toBe("net_worth");
    expect((await top("show my upcoming bills"))?.intent).toBe("upcoming_bills");
    expect((await top("मेरी कुल संपत्ति कितनी है"))?.intent).toBe("net_worth");
    expect((await top("what is the weather in pune"))?.intent).toBe("none");
  }, 120_000);
});

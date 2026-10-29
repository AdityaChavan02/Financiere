import { existsSync, readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Recogniser, pcm16ToFloat, registerSpeech } from "../src/speech.js";
import { Client, freshApp } from "./helpers.js";

/**
 * Speech to text on this computer. The routes are tested with a stand-in recogniser (always, so the rules hold on any
 * machine), and with the real model when it is present on this one.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let calls: Float32Array[] = [];
let active = 0;
let overlapped = false;

const fake: Recogniser = {
  model: "stand-in",
  languages: ["en"],
  transcribe(samples) {
    calls.push(samples);
    active++;
    if (active > 1) overlapped = true;
    const t = Date.now();
    while (Date.now() - t < 5) {
      /* a short busy wait, so overlap would show */
    }
    active--;
    return "  hello there  ";
  },
};
// a recogniser for English and one more language, to see which language each phrase is read in
const langs: string[] = [];
const multi: Recogniser = {
  model: "stand-in (two languages)",
  languages: ["en", "hi"],
  transcribe(_samples, lang) {
    langs.push(lang ?? "en");
    return lang === "hi" ? "नमस्ते" : "hello";
  },
};
const pcm = (seconds: number, value = 1000) => {
  const b = Buffer.alloc(Math.round(seconds * 16000) * 2);
  for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(value, i * 2);
  return b;
};
const post = (url: string, body: Buffer | string, type = "application/octet-stream", cookie = c.cookie) =>
  app.inject({ method: "POST", url, headers: { "content-type": type, "x-financer-csrf": "1", cookie }, payload: body });

beforeAll(async () => {
  ({ app, close } = await freshApp());
  // routes are added before the first request starts the app
  registerSpeech(app, { modelsDir: "stand-in", loader: async () => fake, prefix: "/api/speech-fake" });
  registerSpeech(app, { modelsDir: "stand-in", loader: async () => Promise.reject(new Error("no model here")), prefix: "/api/speech-broken" });
  registerSpeech(app, { modelsDir: "stand-in", loader: async () => multi, prefix: "/api/speech-multi" });
  c = new Client(app);
  await c.req("POST", "/api/auth/register", { householdName: "Speech Home", name: "Asha", email: "asha.speech@example.com", password: "correct-horse-battery", currency: "INR" });
});
afterAll(async () => {
  await close();
});

describe("the speech routes", () => {
  it("say what is installed", async () => {
    expect(JSON.parse((await app.inject({ method: "GET", url: "/api/speech-fake/status", headers: { cookie: c.cookie } })).body)).toEqual({ available: true, model: "stand-in", languages: ["en"] });
    // the app as built has no model folder configured: speech is reported as not installed
    expect(c.json(await c.req("GET", "/api/speech/status"))).toEqual({ available: false, model: "", languages: [] });
  });

  it("turn a phrase into words, and send back only the words", async () => {
    const r = await post("/api/speech-fake/transcribe", pcm(1.5));
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ text: "hello there" });
    expect(calls.at(-1)?.length).toBe(24000);
    // 1000/32768 is the sample value the model is given
    expect(calls.at(-1)?.[0]).toBeCloseTo(1000 / 32768, 6);
  });

  it("refuse a phrase too short to hear, one over thirty seconds, and anything that is not raw audio", async () => {
    expect((await post("/api/speech-fake/transcribe", pcm(0.05))).statusCode).toBe(400);
    expect((await post("/api/speech-fake/transcribe", pcm(31))).statusCode).toBe(413);
    expect((await post("/api/speech-fake/transcribe", pcm(30))).statusCode).toBe(200);
    expect((await post("/api/speech-fake/transcribe", JSON.stringify({ a: 1 }), "application/json")).statusCode).toBe(415);
  });

  it("need a signed-in person", async () => {
    expect((await post("/api/speech-fake/transcribe", pcm(1), "application/octet-stream", "")).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/speech-fake/status" })).statusCode).toBe(401);
  });

  it("say plainly when the model cannot be loaded", async () => {
    const r = await post("/api/speech-broken/transcribe", pcm(1));
    expect(r.statusCode).toBe(503);
    expect(JSON.parse(r.body).error.code).toBe("speech_unavailable");
    expect(JSON.parse((await app.inject({ method: "GET", url: "/api/speech-broken/status", headers: { cookie: c.cookie } })).body).available).toBe(false);
  });

  it("run one phrase at a time, because the model cannot run twice at once", async () => {
    await Promise.all([1, 2, 3, 4].map(() => post("/api/speech-fake/transcribe", pcm(1))));
    expect(overlapped).toBe(false);
  });

  it("keep nothing: no audio or words are written to the database or the audit log", async () => {
    const before = (await app.pool.query("SELECT count(*)::int AS n FROM audit_events")).rows[0]?.n;
    await post("/api/speech-fake/transcribe", pcm(1));
    expect((await app.pool.query("SELECT count(*)::int AS n FROM audit_events")).rows[0]?.n).toBe(before);
    const dump = JSON.stringify((await app.pool.query("SELECT detail FROM audit_events")).rows);
    expect(dump).not.toContain("hello there");
  });
});

describe("samples", () => {
  it("are read as 16-bit little-endian, and a stray byte is dropped", () => {
    const b = Buffer.alloc(5);
    b.writeInt16LE(16384, 0);
    b.writeInt16LE(-32768, 2);
    const f = pcm16ToFloat(b);
    expect(Array.from(f)).toEqual([0.5, -1]);
  });
});

describe("live transcription", () => {
  const base = "/api/speech-fake";
  const start = async () => { const r = await post(`${base}/stream`, "", "application/octet-stream"); return JSON.parse(r.body).id as string; };
  const chunk = (id: string, seconds: number) => post(`${base}/stream/${id}/chunk`, pcm(seconds));

  it("returns the words so far as the phrase grows, and the whole phrase at the end", async () => {
    const id = await start();
    const a = await chunk(id, 0.2); // too little new audio to read again
    expect(JSON.parse(a.body)).toEqual({ text: "", final: false });
    const b = await chunk(id, 0.5);
    expect(JSON.parse(b.body)).toEqual({ text: "hello there", final: false });
    const calls0 = calls.length;
    await chunk(id, 0.1); // less than 0.4 s since the last reading: no extra work
    expect(calls.length).toBe(calls0);
    const end = await post(`${base}/stream/${id}/end`, "", "application/octet-stream");
    expect(JSON.parse(end.body)).toEqual({ text: "hello there", final: true });
    // the whole phrase was read at the end: 0.8 s
    expect(calls.at(-1)?.length).toBe(Math.round(0.8 * 16000));
  });

  it("is over once ended, and keeps nothing", async () => {
    const id = await start();
    await chunk(id, 0.5);
    await post(`${base}/stream/${id}/end`, "", "application/octet-stream");
    expect((await chunk(id, 0.5)).statusCode).toBe(404);
    expect((await post(`${base}/stream/${id}/end`, "", "application/octet-stream")).statusCode).toBe(404);
    expect((await chunk("00000000-0000-4000-8000-000000000000", 0.5)).statusCode).toBe(404);
  });

  it("refuses a phrase over thirty seconds, and a fourth phrase at once", async () => {
    const id = await start();
    for (let i = 0; i < 3; i++) expect((await chunk(id, 10)).statusCode).toBe(200);
    expect((await chunk(id, 1)).statusCode).toBe(413);
    const more = [await start(), await start()];
    expect(more).toHaveLength(2);
    expect((await post(`${base}/stream`, "", "application/octet-stream")).statusCode).toBe(429);
    // end them, so the next test starts clean
    for (const open of [id, ...more]) await post(`${base}/stream/${open}/end`, "", "application/octet-stream");
  });

  it("needs a signed-in person, and refuses anything that is not raw audio", async () => {
    expect((await post(`${base}/stream`, "", "application/octet-stream", "")).statusCode).toBe(401);
    const id = await start();
    expect((await post(`${base}/stream/${id}/chunk`, JSON.stringify({ a: 1 }), "application/json")).statusCode).toBe(415);
  });

  it("says so when no model is installed", async () => {
    expect((await post("/api/speech-broken/stream", "", "application/octet-stream")).statusCode).toBe(503);
  });
});

const MODELS = process.env.TEST_SPEECH_MODELS ?? "C:/Users/Aditya/Desktop/Financiere-models";
const WAV = `${MODELS}/test-audio/p001.wav`;
describe("the language a phrase is spoken in", () => {
  it("reads a one-shot phrase in the language asked for, English when none is named", async () => {
    langs.length = 0;
    expect(JSON.parse((await post("/api/speech-multi/transcribe", pcm(1))).body).text).toBe("hello");
    expect(JSON.parse((await post("/api/speech-multi/transcribe?lang=hi", pcm(1))).body).text).toBe("नमस्ते");
    expect(langs).toEqual(["en", "hi"]);
  });

  it("keeps a live phrase in its language from the first piece to the end", async () => {
    langs.length = 0;
    const id = JSON.parse((await post("/api/speech-multi/stream?lang=hi", "", "application/octet-stream")).body).id as string;
    await post(`/api/speech-multi/stream/${id}/chunk`, pcm(0.6));
    const end = JSON.parse((await post(`/api/speech-multi/stream/${id}/end`, "")).body);
    expect(end.text).toBe("नमस्ते");
    expect(new Set(langs)).toEqual(new Set(["hi"]));
  });

  it("refuses a language the install cannot hear, and lists the ones it can", async () => {
    expect((await post("/api/speech-multi/stream?lang=ta", "")).statusCode).toBe(400);
    const st = JSON.parse((await app.inject({ method: "GET", url: "/api/speech-multi/status", headers: { cookie: c.cookie } })).body);
    expect(st.languages).toEqual(["en", "hi"]);
  });
});

describe.skipIf(!existsSync(`${MODELS}/moonshine-tiny-onnx/config.json`) || !existsSync(WAV))("the real speech model", () => {
  it("hears a spoken request correctly, on this computer", async () => {
    const f = await freshApp({ SPEECH_MODELS_DIR: MODELS });
    try {
      const real = new Client(f.app);
      await real.req("POST", "/api/auth/register", { householdName: "Real", name: "Ravi", email: "ravi.speech@example.com", password: "correct-horse-battery", currency: "INR" });
      expect(real.json<{ available: boolean }>(await real.req("GET", "/api/speech/status")).available).toBe(true);
      const wav = readFileSync(WAV);
      const data = wav.subarray(44); // 16 kHz, 16-bit, mono, canonical 44-byte header
      const r = await f.app.inject({ method: "POST", url: "/api/speech/transcribe", headers: { "content-type": "application/octet-stream", "x-financer-csrf": "1", cookie: real.cookie }, payload: data });
      expect(r.statusCode).toBe(200);
      expect(JSON.parse(r.body).text).toMatch(/add (450|four hundred and fifty) rupees for coffee/i);
    } finally {
      await f.close();
    }
  }, 120_000);
});

describe.skipIf(!existsSync(`${MODELS}/moonshine-tiny-onnx/config.json`) || !existsSync(WAV))("live transcription with the real model", () => {
  it("shows words while the phrase is still being spoken, and ends on the right sentence", async () => {
    const f = await freshApp({ SPEECH_MODELS_DIR: MODELS });
    try {
      const real = new Client(f.app);
      await real.req("POST", "/api/auth/register", { householdName: "Live", name: "Ravi", email: "ravi.live@example.com", password: "correct-horse-battery", currency: "INR" });
      const send = (url: string, body: Buffer | string, type = "application/octet-stream") =>
        f.app.inject({ method: "POST", url, headers: { "content-type": type, "x-financer-csrf": "1", cookie: real.cookie }, payload: body });
      const id = JSON.parse((await send("/api/speech/stream", "", "application/octet-stream")).body).id as string;
      const data = readFileSync(WAV).subarray(44);
      const piece = 16000; // half a second of 16-bit samples
      const seen: string[] = [];
      for (let at = 0; at < data.length; at += piece) {
        const r = await send(`/api/speech/stream/${id}/chunk`, data.subarray(at, at + piece));
        seen.push(JSON.parse(r.body).text);
      }
      const words = seen.filter((t) => t !== "");
      // words appeared before the end of the audio, and grew as more was heard
      expect(words.length).toBeGreaterThan(1);
      expect(words[0]?.length).toBeLessThan((words.at(-1) as string).length + 1);
      const end = JSON.parse((await send(`/api/speech/stream/${id}/end`, "")).body).text as string;
      expect(end).toMatch(/add (450|four hundred and fifty) rupees for coffee/i);
    } finally {
      await f.close();
    }
  }, 120_000);
});

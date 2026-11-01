import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { speakable, registerSpeaker } from "../src/tts/speak.js";
import { wavBytes } from "../src/tts/wav.js";

const MODELS = process.env.TEST_SPEECH_MODELS ?? "C:/Users/Aditya/Desktop/Financiere-models";
const HAS_VOICE =
  existsSync(join(MODELS, "kokoro", "onnx", "model_quantized.onnx")) &&
  existsSync(join(MODELS, "tts-data", "cmudict.dict"));

describe("speakable", () => {
  it("keeps ordinary sentences", () => {
    expect(speakable("You spent four hundred rupees. Do you want a budget?")).toBe(
      "You spent four hundred rupees. Do you want a budget?",
    );
  });

  it("leaves out a sentence with a masked card or account number", () => {
    expect(speakable("Your HDFC card ••1234 was charged. Your salary came in.")).toBe("Your salary came in.");
    expect(speakable("Account xxxx1234 is low. Top it up?")).toBe("Top it up?");
    expect(speakable("Card **9876 is blocked. Shall I call it a day?")).toBe("Shall I call it a day?");
  });

  it("leaves out a sentence with an account-like run of digits", () => {
    expect(speakable("Your account 123456789012 needs a check. Done for now.")).toBe("Done for now.");
  });

  it("is empty when nothing may be read", () => {
    expect(speakable("Card ••1234")).toBe("");
  });
});

describe("wav output", () => {
  it("writes a 16-bit mono WAV at the rate given, with the sample count in the header", () => {
    const pcm = Float32Array.from([0, 0.5, -0.5, 1, -1]);
    const b = wavBytes(pcm, 24000);
    expect(b.toString("ascii", 0, 4)).toBe("RIFF");
    expect(b.toString("ascii", 8, 12)).toBe("WAVE");
    expect(b.readUInt32LE(24)).toBe(24000);
    expect(b.readUInt16LE(34)).toBe(16);
    expect(b.readUInt32LE(40)).toBe(pcm.length * 2);
    // sample 1 is 0.5, sample 2 is -0.5, sample 3 is 1 (full scale), sample 4 is -1
    expect(b.readInt16LE(44 + 1 * 2)).toBe(Math.round(0.5 * 32767));
    expect(b.readInt16LE(44 + 2 * 2)).toBe(Math.round(-0.5 * 32767));
    expect(b.readInt16LE(44 + 3 * 2)).toBe(32767);
    expect(b.readInt16LE(44 + 4 * 2)).toBe(-32767);
  });
});

describe("POST /api/speech/speak without the voice installed", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = Fastify();
    registerSpeaker(app, { modelsDir: mkdtempSync(join(tmpdir(), "no-voice-")) });
    await app.ready();
  });
  afterAll(() => app.close());

  it("says the voice is not installed", async () => {
    const r = await app.inject({ method: "GET", url: "/api/speech/voices" });
    expect(r.json()).toEqual({ available: false, voices: { en: [], hi: [] } });
    const s = await app.inject({
      method: "POST",
      url: "/api/speech/speak",
      payload: { text: "Hello", lang: "en" },
    });
    expect(s.statusCode).toBe(503);
  });
});

describe.skipIf(!HAS_VOICE)("POST /api/speech/speak with the voice", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = Fastify();
    app.get("/ping", async () => ({ ok: true }));
    registerSpeaker(app, { modelsDir: MODELS });
    await app.ready();
  });
  afterAll(() => app.close());

  it("keeps answering other requests at once while a reply is being made (the voice has its own thread)", async () => {
    const speaking = app.inject({
      method: "POST",
      url: "/api/speech/speak",
      payload: { text: "You have four thousand rupees left to spend this month.", lang: "en" },
    });
    let done = false;
    void speaking.then(() => {
      done = true;
    });
    const waits: number[] = [];
    // let the reply start, then ask for something else over and over until it is finished
    await new Promise((r) => setTimeout(r, 300));
    while (!done) {
      const t = Date.now();
      const r = await app.inject({ method: "GET", url: "/ping" });
      expect(r.statusCode).toBe(200);
      waits.push(Date.now() - t);
      await new Promise((r) => setTimeout(r, 50));
    }
    expect((await speaking).statusCode).toBe(200);
    expect(waits.length, "requests answered while the reply was being made").toBeGreaterThan(5);
    expect(Math.max(...waits), "the slowest other request, in ms").toBeLessThan(1000);
  }, 120000);

  it("lists the English and Hindi voices", async () => {
    const r = await app.inject({ method: "GET", url: "/api/speech/voices" });
    expect(r.json().available).toBe(true);
    expect(r.json().voices.hi).toContain("hf_alpha");
  });

  it("answers with a WAV for a sentence", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/speech/speak",
      payload: { text: "Your salary was credited.", lang: "en" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("audio/wav");
    expect(r.rawPayload.toString("ascii", 0, 4)).toBe("RIFF");
    expect(r.rawPayload.length).toBeGreaterThan(44 + 24000 * 2 * 0.5);
  }, 120000);

  it("answers 204 when every sentence is masked", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/speech/speak",
      payload: { text: "Card ••1234", lang: "en" },
    });
    expect(r.statusCode).toBe(204);
  });

  it("refuses a voice from the other language", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/speech/speak",
      payload: { text: "Hello", lang: "en", voice: "hf_alpha" },
    });
    expect(r.statusCode).toBe(400);
  });

  it("refuses an unknown language", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/speech/speak",
      payload: { text: "Hello", lang: "fr" },
    });
    expect(r.statusCode).toBe(400);
  });
});

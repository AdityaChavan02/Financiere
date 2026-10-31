import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installPack, packInstalled, safeRelative, type Pack } from "../src/models/install.js";
import { PACKS } from "../src/models/packs.js";
import { registerModelPacks } from "../src/models/routes.js";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const BODY = Buffer.from("hello model pack\n");
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/ok.bin") return res.end(BODY);
    if (req.url === "/tampered.bin") return res.end(Buffer.from("something else entirely"));
    res.statusCode = 404;
    res.end("nope");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  base = `http://127.0.0.1:${port}`;
});
afterAll(() => server.close());

const pack = (overrides: Partial<Pack["files"] extends (infer F)[] | null ? F : never>, file = "ok.bin"): Pack => ({
  id: "test",
  title: "test pack",
  purpose: "test",
  licence: "test",
  files: [{ path: "sub/ok.bin", url: `${base}/${file}`, bytes: BODY.length, sha256: sha(BODY), ...overrides }],
});

describe("a model pack is kept only when every file is exactly right", () => {
  it("downloads, checks size and hash, and keeps the file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "models-ok-"));
    await installPack(dir, pack({}));
    expect(readFileSync(join(dir, "sub/ok.bin"))).toEqual(BODY);
    expect(packInstalled(dir, pack({}))).toBe(true);
    expect(existsSync(join(dir, "sub/ok.bin.partial"))).toBe(false);
  });

  it("does not fetch again a file that is already there and right", async () => {
    const dir = mkdtempSync(join(tmpdir(), "models-again-"));
    await installPack(dir, pack({}));
    let fetched = 0;
    await installPack(dir, pack({}), (async (...a: Parameters<typeof fetch>) => {
      fetched++;
      return fetch(...a);
    }) as typeof fetch);
    expect(fetched).toBe(0);
  });

  it("refuses a file with the wrong hash and leaves nothing behind", async () => {
    const dir = mkdtempSync(join(tmpdir(), "models-hash-"));
    await expect(installPack(dir, pack({ sha256: "0".repeat(64) }))).rejects.toThrow(/not the one published/);
    expect(existsSync(join(dir, "sub/ok.bin"))).toBe(false);
    expect(existsSync(join(dir, "sub/ok.bin.partial"))).toBe(false);
  });

  it("refuses a file of the wrong size", async () => {
    const dir = mkdtempSync(join(tmpdir(), "models-size-"));
    await expect(installPack(dir, pack({ bytes: BODY.length + 1 }))).rejects.toThrow(/not the one published/);
    expect(existsSync(join(dir, "sub/ok.bin"))).toBe(false);
  });

  it("refuses a file that does not match the published content, even when the size is right", async () => {
    const dir = mkdtempSync(join(tmpdir(), "models-tamper-"));
    const p: Pack = { ...pack({}, "tampered.bin") };
    await expect(installPack(dir, p)).rejects.toThrow(/not the one published/);
    expect(existsSync(join(dir, "sub/ok.bin"))).toBe(false);
  });

  it("says so when the server does not have the file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "models-404-"));
    await expect(installPack(dir, pack({}, "missing.bin"))).rejects.toThrow(/answered 404/);
  });

  it("refuses a path that leaves the models folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "models-path-"));
    const p: Pack = { ...pack({}), files: [{ path: "../escape.bin", url: `${base}/ok.bin`, bytes: BODY.length, sha256: sha(BODY) }] };
    await expect(installPack(dir, p)).rejects.toThrow(/unsafe path/);
  });

  it("a pack without published files cannot be installed, and says why", async () => {
    await expect(installPack(mkdtempSync(join(tmpdir(), "models-na-")), { id: "x", title: "x", purpose: "x", licence: "x", files: null, unavailable: "not yet" })).rejects.toThrow(/not yet/);
  });
});

describe("which paths are safe", () => {
  it("accepts names inside the models folder and refuses the rest", () => {
    expect(safeRelative("Xenova/multilingual-e5-small/config.json")).toBe(true);
    expect(safeRelative("../x")).toBe(false);
    expect(safeRelative("a/../../x")).toBe(false);
    expect(safeRelative("/etc/passwd")).toBe(false);
    expect(safeRelative("C:/x")).toBe(false);
    expect(safeRelative("")).toBe(false);
  });
});

describe("the pack list and the consent rule", () => {
  it("lists every pack, and marks the unpublished ones as not available", async () => {
    const app = Fastify();
    registerModelPacks(app, { modelsDir: mkdtempSync(join(tmpdir(), "models-list-")) });
    const r = await app.inject({ method: "GET", url: "/api/models/packs" });
    const list = r.json() as { id: string; available: boolean; installed: boolean; source: string | null }[];
    expect(list.map((p) => p.id)).toEqual(PACKS.map((p) => p.id));
    expect(list.find((p) => p.id === "decision-model")?.available).toBe(true);
    expect(list.find((p) => p.id === "speech-indian")?.available).toBe(false);
    expect(list.every((p) => p.installed === false)).toBe(true);
    // an available pack names where it is fetched from; an unpublished one has no source yet
    expect(list.find((p) => p.id === "decision-model")?.source).toBe("huggingface.co");
    expect(list.find((p) => p.id === "speech-indian")?.source).toBeNull();
    await app.close();
  });

  it("the voices pack is published, with a size and a hash for every file, and the server keeps files only in its own models folder", async () => {
    const voices = PACKS.find((p) => p.id === "voices");
    expect(voices?.files?.length).toBeGreaterThan(10);
    for (const f of voices?.files ?? []) {
      expect(f.sha256, f.path).toMatch(/^[0-9a-f]{64}$/);
      expect(f.bytes, f.path).toBeGreaterThan(0);
      expect(safeRelative(f.path), f.path).toBe(true);
    }
    // the model and the pronunciation list are where the speech route looks for them
    const paths = (voices?.files ?? []).map((f) => f.path);
    expect(paths).toContain("kokoro/onnx/model_quantized.onnx");
    expect(paths).toContain("tts-data/cmudict.dict");
    // with no folder set aside nothing can be kept, so nothing is offered and an install is refused
    const app = Fastify();
    registerModelPacks(app, { modelsDir: "" });
    const list = (await app.inject({ method: "GET", url: "/api/models/packs" })).json() as { available: boolean }[];
    expect(list.every((p) => p.available === false)).toBe(true);
    expect((await app.inject({ method: "POST", url: "/api/models/install", payload: { pack: "decision-model", consent: true } })).statusCode).toBe(409);
    await app.close();
  });

  it("refuses to download without the person's explicit yes", async () => {
    const app = Fastify();
    registerModelPacks(app, { modelsDir: mkdtempSync(join(tmpdir(), "models-consent-")) });
    const noConsent = await app.inject({ method: "POST", url: "/api/models/install", payload: { pack: "decision-model" } });
    expect(noConsent.statusCode).toBe(400);
    const notYes = await app.inject({ method: "POST", url: "/api/models/install", payload: { pack: "decision-model", consent: false } });
    expect(notYes.statusCode).toBe(400);
    await app.close();
  });

  it("answers 404 for an unknown pack and 409 for one that is not published", async () => {
    const app = Fastify();
    registerModelPacks(app, { modelsDir: mkdtempSync(join(tmpdir(), "models-unknown-")) });
    expect((await app.inject({ method: "POST", url: "/api/models/install", payload: { pack: "nope", consent: true } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/models/install", payload: { pack: "speech-indian", consent: true } })).statusCode).toBe(409);
    await app.close();
  });
});

describe("the install route in the real app (E4.2)", () => {
  it("refuses a person who is not signed in, for the list and for an install", async () => {
    const { freshApp } = await import("./helpers.js");
    const { app, close } = await freshApp();
    try {
      expect((await app.inject({ method: "GET", url: "/api/models/packs" })).statusCode).toBe(401);
      const res = await app.inject({
        method: "POST",
        url: "/api/models/install",
        headers: { "x-financer-csrf": "1", "content-type": "application/json" },
        payload: { pack: "stt-english", consent: true },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await close();
    }
  });
});

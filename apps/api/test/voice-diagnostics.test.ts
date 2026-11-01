import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { maskForLog } from "../src/voice-diagnostics.js";
import { Client, freshApp } from "./helpers.js";

describe("what the voice log keeps", () => {
  it("hides long numbers and email addresses, and keeps the words", () => {
    expect(maskForLog("pay 1234567890123 to ramesh")).toBe("pay # to ramesh");
    expect(maskForLog("card 4111 1111 1111 1111 expires")).toBe("card # expires");
    expect(maskForLog("mail asha@example.com now")).toBe("mail (email) now");
    expect(maskForLog("add 450 rupees for coffee")).toBe("add 450 rupees for coffee");
  });
});

describe("the voice log", () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;
  let c: Client;
  const dir = mkdtempSync(join(tmpdir(), "voice-log-"));
  // one file for each household: the only one here
  const logs = () => (existsSync(join(dir, "logs")) ? readdirSync(join(dir, "logs")).filter((f) => /^voice-[0-9a-f-]{36}\.jsonl$/.test(f)) : []);
  const file = () => join(dir, "logs", logs()[0] ?? "none");

  beforeAll(async () => {
    const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000", STORAGE_DIR: dir });
    app = f.app;
    close = f.close;
    c = new Client(app);
    expect((await c.req("POST", "/api/auth/register", { householdName: "Log", name: "Owner", email: "log@example.com", password: "a long log password", currency: "INR" })).statusCode).toBe(201);
  });
  afterAll(async () => close());

  it("writes what the page reports, with numbers hidden, and only while the switch is on", async () => {
    const sent = await c.req("POST", "/api/diagnostics/voice", {
      session: "abc123",
      events: [
        { t: Date.now(), ev: "phrase_end", text: "pay account 123456789012 please", ms: 812 },
        { t: Date.now(), ev: "answer", reply: "You spent ₹500.00", debug: { path: "data", detail: { metric: "total" } } },
      ],
    });
    expect(sent.statusCode).toBe(204);
    const lines = readFileSync(file(), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ session: "abc123", ev: "phrase_end", text: "pay account # please", ms: 812 });
    expect(JSON.stringify(lines)).not.toContain("123456789012");
    expect(lines[1]).toMatchObject({ ev: "answer", debug: { path: "data" } });

    // switched off: nothing more is written
    expect((await c.req("PATCH", "/api/settings", { set: { voiceDiagnostics: false } })).statusCode).toBe(200);
    await c.req("POST", "/api/diagnostics/voice", { session: "abc123", events: [{ t: Date.now(), ev: "more", text: "should not be kept" }] });
    expect(readFileSync(file(), "utf8")).not.toContain("should not be kept");
    await c.req("PATCH", "/api/settings", { set: { voiceDiagnostics: true } });
  });

  it("is read, downloaded and cleared by the owner, and refused without sign-in", async () => {
    const read = c.json<{ lines: { ev: string }[] }>(await c.req("GET", "/api/diagnostics/voice?limit=10"));
    expect(read.lines.map((l) => l.ev)).toContain("answer");
    const download = await c.req("GET", "/api/diagnostics/voice/download");
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-disposition"]).toContain("voice-log.jsonl");
    expect((await app.inject({ method: "GET", url: "/api/diagnostics/voice", headers: { "x-financer-csrf": "1" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/diagnostics/voice", headers: { "x-financer-csrf": "1" }, payload: { session: "x", events: [] } })).statusCode).toBe(401);
    expect((await c.req("DELETE", "/api/diagnostics/voice")).statusCode).toBe(204);
    expect(existsSync(file())).toBe(false);
  });

  it("is one log for each person: two people in one household never read each other's", async () => {
    const inv = await c.req("POST", "/api/members/invitations", { email: "second@example.com", role: "member" });
    const token = c.json<{ path: string }>(inv).path.split("token=")[1] as string;
    const second = new Client(app);
    expect((await second.req("POST", "/api/auth/accept-invitation", { token, name: "Second", password: "a perfectly long password" })).statusCode).toBeLessThan(300);
    await c.req("POST", "/api/diagnostics/voice", { session: "own", events: [{ t: Date.now(), ev: "phrase_end", text: "FIRST person's words" }] });
    await second.req("POST", "/api/diagnostics/voice", { session: "two", events: [{ t: Date.now(), ev: "phrase_end", text: "SECOND person's words" }] });
    const mine = (await c.req("GET", "/api/diagnostics/voice")).body;
    const theirs = (await second.req("GET", "/api/diagnostics/voice")).body;
    expect(mine).toContain("FIRST person's words");
    expect(mine).not.toContain("SECOND person's words");
    expect(theirs).toContain("SECOND person's words");
    expect(theirs).not.toContain("FIRST person's words");
    expect((await second.req("GET", "/api/diagnostics/voice/download")).body).not.toContain("FIRST");
    // clearing one's own leaves the other's
    expect((await second.req("DELETE", "/api/diagnostics/voice")).statusCode).toBe(204);
    expect((await c.req("GET", "/api/diagnostics/voice")).body).toContain("FIRST person's words");
  });

  it("limits what one request can write", async () => {
    const tooMany = Array.from({ length: 101 }, () => ({ t: Date.now(), ev: "x" }));
    expect((await c.req("POST", "/api/diagnostics/voice", { session: "s", events: tooMany })).statusCode).toBe(400);
  });
});

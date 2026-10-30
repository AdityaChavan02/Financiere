import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * The screen language a person chose is kept on their profile, so it follows them to another device. It is theirs
 * alone, it starts empty (so a device's own choice is not overridden by a guess), and it only takes a language code.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let asha: Client;
let ravi: Client;

beforeAll(async () => {
  ({ app, close } = await freshApp({ REGISTRATION: "open" }));
  asha = new Client(app);
  await asha.req("POST", "/api/auth/register", {
    householdName: "Lang Home",
    name: "Asha",
    email: "asha.lang@example.com",
    password: "correct-horse-battery",
    currency: "INR",
    acceptNotice: true,
  });
  ravi = new Client(app);
  await ravi.req("POST", "/api/auth/register", {
    householdName: "Other Home",
    name: "Ravi",
    email: "ravi.lang@example.com",
    password: "correct-horse-battery",
    currency: "INR",
    acceptNotice: true,
  });
});
afterAll(async () => {
  await close();
});

const language = async (c: Client) =>
  c.json<{ preferences: { language: string | null } }>(await c.req("GET", "/api/user-preferences"))
    .preferences.language;

describe("the language a person chose", () => {
  it("starts empty, so nothing is guessed for a person who has not chosen", async () => {
    expect(await language(asha)).toBeNull();
  });

  it("is saved, and read back on another device", async () => {
    const r = await asha.req("PATCH", "/api/user-preferences", { language: "hi" });
    expect(r.statusCode, r.body).toBe(200);
    const otherDevice = new Client(app);
    const login = await otherDevice.req("POST", "/api/auth/login", {
      email: "asha.lang@example.com",
      password: "correct-horse-battery",
    });
    expect(login.statusCode, login.body).toBe(200);
    expect(await language(otherDevice)).toBe("hi");
  });

  it("can be changed, and changing it leaves the assistant's settings alone", async () => {
    await asha.req("PATCH", "/api/user-preferences", { assistantName: "Munim" });
    await asha.req("PATCH", "/api/user-preferences", { language: "mr" });
    const p = asha.json<{ preferences: { language: string; assistantName: string } }>(
      await asha.req("GET", "/api/user-preferences"),
    ).preferences;
    expect(p.language).toBe("mr");
    expect(p.assistantName).toBe("Munim");
  });

  it("belongs to the person: another person's stays empty", async () => {
    expect(await language(ravi)).toBeNull();
  });

  it("takes only a language code", async () => {
    for (const bad of ["Hindi", "<script>", "h", "hindi-india", ""]) {
      const r = await asha.req("PATCH", "/api/user-preferences", { language: bad });
      expect(r.statusCode, bad).toBe(400);
    }
    expect(await language(asha)).toBe("mr");
  });
});

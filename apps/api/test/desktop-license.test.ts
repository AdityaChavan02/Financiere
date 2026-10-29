import { describe, expect, it } from "vitest";
import { parseLicenseStatus, registerDesktopLicense } from "../src/desktop-license.js";
import { Client, freshApp } from "./helpers.js";

describe("the licence status the shell hands over", () => {
  it("is read only when it is exactly what the shell writes", () => {
    expect(parseLicenseStatus(JSON.stringify({ state: "expiring", daysLeft: 5, seats: 4, holder: "Asha" }))).toEqual({
      state: "expiring",
      daysLeft: 5,
      seats: 4,
      holder: "Asha",
    });
    expect(parseLicenseStatus(JSON.stringify({ state: "valid", daysLeft: null, seats: null, holder: "Asha" }))?.state).toBe("valid");
  });
  it("is ignored, never half-believed, when missing or malformed", () => {
    for (const bad of [
      undefined,
      "",
      "not json",
      "{}",
      JSON.stringify({ state: "forever", daysLeft: 1, seats: 1, holder: "x" }),
      JSON.stringify({ state: "valid", daysLeft: "soon", seats: 1, holder: "x" }),
      JSON.stringify({ state: "valid", daysLeft: 1, seats: 0, holder: "x" }),
      JSON.stringify({ state: "valid", daysLeft: 1, seats: 1, holder: "x".repeat(201) }),
    ])
      expect(parseLicenseStatus(bad as string | undefined), String(bad)).toBeNull();
  });
});

describe("GET /api/desktop/license", () => {
  it("reports the licence to a signed-in person, and 'none' when there is no shell", async () => {
    const f = await freshApp();
    try {
      registerDesktopLicense(f.app, { state: "grace", daysLeft: -3, seats: 4, holder: "Asha Rao" });
      const c = new Client(f.app);
      await c.req("POST", "/api/auth/register", { householdName: "Lic Home", name: "Asha", email: "asha.lic@example.com", password: "correct-horse-battery", currency: "INR" });
      expect(c.json(await c.req("GET", "/api/desktop/license"))).toEqual({ state: "grace", daysLeft: -3, seats: 4, holder: "Asha Rao" });
      // not signed in: refused, so the holder's name is not shown to anyone who has not signed in
      expect((await new Client(f.app).req("GET", "/api/desktop/license")).statusCode).toBe(401);
    } finally {
      await f.close();
    }
    const g = await freshApp();
    try {
      registerDesktopLicense(g.app, null);
      const c = new Client(g.app);
      await c.req("POST", "/api/auth/register", { householdName: "No Lic", name: "Ravi", email: "ravi.lic@example.com", password: "correct-horse-battery", currency: "INR" });
      expect(c.json<{ state: string }>(await c.req("GET", "/api/desktop/license")).state).toBe("none");
    } finally {
      await g.close();
    }
  });
});

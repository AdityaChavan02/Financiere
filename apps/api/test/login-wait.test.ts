import { describe, expect, it } from "vitest";
import { loginWaitSeconds } from "../src/security.js";

describe("loginWaitSeconds", () => {
  it("is nothing for four wrong passwords, then 30 s doubling to a 15 minute ceiling", () => {
    expect([0, 3, 4].map(loginWaitSeconds)).toEqual([0, 0, 0]);
    expect([5, 6, 7, 8].map(loginWaitSeconds)).toEqual([30, 60, 120, 240]);
    expect([9, 10, 50].map(loginWaitSeconds)).toEqual([480, 900, 900]);
  });
});

import type { FastifyInstance } from "fastify";
import { afterAll } from "vitest";
import { Client, freshApp } from "./helpers.js";

let close: (() => Promise<void>) | undefined;
afterAll(async () => close?.());

describe("sign-in wait", () => {
  it("lets four wrong passwords pass, restarts the count after a right one, and waits on the fifth wrong in a row", async () => {
    let app: FastifyInstance;
    ({ app, close } = await freshApp({
      LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
      LOGIN_FAILURES_PER_ACCOUNT: "1000",
    }));
    await new Client(app).req("POST", "/api/auth/register", {
      householdName: "T",
      name: "Ravi",
      email: "ravi@example.com",
      password: "correct-horse-battery",
    });
    const go = (password: string) =>
      new Client(app).req("POST", "/api/auth/login", { email: "ravi@example.com", password });
    for (let i = 0; i < 4; i++) expect((await go("wrong password!")).statusCode).toBe(401);
    expect((await go("correct-horse-battery")).statusCode).toBe(200);
    for (let i = 0; i < 5; i++) expect((await go("wrong password!")).statusCode).toBe(401);
    const blocked = await go("correct-horse-battery");
    expect(blocked.statusCode).toBe(429);
    expect(
      blocked.json().error.details?.retryAfterSeconds ?? blocked.json().details?.retryAfterSeconds,
    ).toBeGreaterThan(0);
  });
});

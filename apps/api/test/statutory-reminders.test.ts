import { type IsoDate, statutoryReminders, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** Indian tax and GST dates reach the bell as general reminders, each awaiting a CA's confirmation. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Tax",
    name: "Owner",
    email: "tax@example.com",
    password: "a long tax password",
    currency: "INR",
  });
});
afterAll(async () => close());

const bell = async () =>
  c
    .json<{ items: { key: string; title: string; body: string }[] }>(await c.req("GET", "/api/notifications"))
    .items.filter((i) => i.key.startsWith("statutory:"));

describe("statutory reminders in the bell", () => {
  it("shows exactly the dates the calendar says are near, and says each is for an accountant to confirm", async () => {
    await c.req("PATCH", "/api/settings", {
      set: { statutoryAudiences: ["taxpayer", "salaried", "business"], alertLookaheadDays: 60 },
    });
    const today = todayIn("Asia/Kolkata") as IsoDate;
    const expected = statutoryReminders(today, ["taxpayer", "salaried", "business"], 60, 7).map(
      (r) => `statutory:${r.key}`,
    );
    const got = await bell();
    expect(got.map((i) => i.key).sort()).toEqual(expected.sort());
    expect(got.every((i) => /accountant/i.test(i.body))).toBe(true);
  }, 60_000);

  it("can be switched off for the household", async () => {
    await c.req("PATCH", "/api/settings", { set: { statutoryReminders: false } });
    expect(await bell()).toHaveLength(0);
  }, 60_000);

  it("a dismissed date stays dismissed", async () => {
    await c.req("PATCH", "/api/settings", { set: { statutoryReminders: true, alertLookaheadDays: 365 } });
    const first = (await bell())[0];
    expect(first).toBeTruthy();
    await c.req("POST", "/api/notifications/state", { key: first?.key, state: "dismissed" });
    expect((await bell()).some((i) => i.key === first?.key)).toBe(false);
  }, 60_000);
});

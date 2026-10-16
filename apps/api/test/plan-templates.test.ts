import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** Plan templates: built-in and own, choosing one changes the plan, and nobody sees another person's. */
let app: FastifyInstance;
let close: () => Promise<void>;
let a: Client;
let other: Client;

const answers = {
  name: "Calm and steady",
  onCrash: "wait",
  tolerableFallPct: 20,
  priority: "steady",
  yearsAhead: 15,
  income: "steady",
  emergencyMonths: 6,
  savingsRatePct: 20,
  avoid: [],
};

interface TemplateView {
  id: string;
  name: string;
  builtIn: boolean;
  allocation: Record<string, number> | null;
  expectedReturnPct: number | null;
}

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000", REGISTRATION: "open" }));
  a = new Client(app);
  await a.req("POST", "/api/auth/register", {
    householdName: "Home",
    name: "Asha",
    email: "asha@example.com",
    password: "a long enough password 1",
    acceptNotice: true,
  });
  other = new Client(app);
  await other.req("POST", "/api/auth/register", {
    householdName: "Elsewhere",
    name: "Ravi",
    email: "ravi@example.com",
    password: "another long password 1",
    acceptNotice: true,
  });
});
afterAll(async () => close());

describe("plan templates", () => {
  it("lists at least five built-in templates, with the life-stage plan in use to begin with", async () => {
    const r = a.json<{ activeId: string; templates: TemplateView[] }>(
      await a.req("GET", "/api/plan/templates"),
    );
    expect(r.templates.filter((t) => t.builtIn).length).toBeGreaterThanOrEqual(5);
    expect(r.activeId).toBe("life-stage");
  });

  it("choosing a template changes the plan's target mix and checks its guardrails", async () => {
    const before = a.json<{
      plan: { allocation: { target: Record<string, number> } };
      template: { id: string };
    }>(await a.req("GET", "/api/plan?months=240"));
    expect(before.template.id).toBe("life-stage");

    const put = await a.req("PUT", "/api/plan/templates/active", { id: "patient-compounder" });
    expect(put.statusCode).toBe(200);
    const after = a.json<{
      plan: { allocation: { target: Record<string, number> } };
      assumptions: { emergencyMonths: number; returns: { equity: number } };
      template: { id: string; fixedMix: boolean; guardrails: { id: string; status: string }[] };
    }>(await a.req("GET", "/api/plan?months=240"));
    expect(after.template.id).toBe("patient-compounder");
    expect(after.template.fixedMix).toBe(true);
    expect(after.plan.allocation.target.equity).toBe(90);
    expect(after.plan.allocation.target.debt).toBe(10);
    // the template's own settings were laid over the person's
    expect(after.assumptions.returns.equity).toBe(11);
    expect(after.template.guardrails.map((g) => g.id)).toEqual(["equity", "saving", "emergency"]);
    // no records yet: nothing can be measured, and it says so rather than pretending
    expect(after.template.guardrails.every((g) => g.status === "info")).toBe(true);
  });

  it("shows what another template would give without choosing it", async () => {
    const looked = a.json<{
      plan: { allocation: { target: Record<string, number> } };
      template: { id: string; inUse: boolean };
    }>(await a.req("GET", "/api/plan?months=240&template=four-quarters"));
    expect(looked.template).toMatchObject({ id: "four-quarters", inUse: false });
    expect(looked.plan.allocation.target).toMatchObject({ equity: 25, gold: 25 });
    // the one in use did not change
    const still = a.json<{ template: { id: string; inUse: boolean } }>(
      await a.req("GET", "/api/plan?months=240"),
    );
    expect(still.template).toMatchObject({ id: "patient-compounder", inUse: true });
  });

  it("refuses an unknown template", async () => {
    expect((await a.req("PUT", "/api/plan/templates/active", { id: "nope" })).statusCode).toBe(404);
  });

  it("makes a template from answers, saves it, uses it, and shows a preview first", async () => {
    const preview = a.json<{ template: TemplateView & { psychology: string } }>(
      await a.req("POST", "/api/plan/templates/preview", answers),
    );
    expect(Object.values(preview.template.allocation ?? {}).reduce((s, n) => s + n, 0)).toBe(100);
    expect(preview.template.psychology).toContain("20%");

    const made = await a.req("POST", "/api/plan/templates", answers);
    expect(made.statusCode).toBe(201);
    const t = a.json<{ template: TemplateView; activeId: string }>(made);
    expect(t.activeId).toBe(t.template.id);
    expect(t.template.builtIn).toBe(false);

    const list = a.json<{ activeId: string; templates: TemplateView[] }>(
      await a.req("GET", "/api/plan/templates"),
    );
    expect(list.templates.find((x) => x.id === t.template.id)?.name).toBe("Calm and steady");
    expect(list.activeId).toBe(t.template.id);

    const plan = a.json<{
      plan: { allocation: { target: Record<string, number> } };
      template: { id: string };
    }>(await a.req("GET", "/api/plan?months=240"));
    expect(plan.template.id).toBe(t.template.id);
    expect(plan.plan.allocation.target.equity).toBe(t.template.allocation?.equity);
  });

  it("nobody else sees, chooses, changes or deletes it", async () => {
    const list = a.json<{ templates: TemplateView[] }>(await a.req("GET", "/api/plan/templates"));
    const mine = list.templates.find((t) => !t.builtIn) as TemplateView;
    const theirs = other.json<{ templates: TemplateView[] }>(await other.req("GET", "/api/plan/templates"));
    expect(theirs.templates.some((t) => t.id === mine.id)).toBe(false);
    expect((await other.req("PUT", "/api/plan/templates/active", { id: mine.id })).statusCode).toBe(404);
    expect((await other.req("PUT", `/api/plan/templates/${mine.id}`, answers)).statusCode).toBe(404);
    expect((await other.req("DELETE", `/api/plan/templates/${mine.id}`)).statusCode).toBe(404);
    // still there for its owner
    const again = a.json<{ templates: TemplateView[] }>(await a.req("GET", "/api/plan/templates"));
    expect(again.templates.some((t) => t.id === mine.id)).toBe(true);
  });

  it("editing rebuilds it from new answers; deleting the one in use falls back to the life-stage plan", async () => {
    const list = a.json<{ templates: TemplateView[] }>(await a.req("GET", "/api/plan/templates"));
    const mine = list.templates.find((t) => !t.builtIn) as TemplateView;
    const edit = a.json<{ template: TemplateView }>(
      await a.req("PUT", `/api/plan/templates/${mine.id}`, {
        ...answers,
        name: "Bolder",
        tolerableFallPct: 40,
        priority: "growth",
      }),
    );
    expect(edit.template.name).toBe("Bolder");
    expect((edit.template.allocation?.equity ?? 0) > (mine.allocation?.equity ?? 0)).toBe(true);

    expect((await a.req("DELETE", `/api/plan/templates/${mine.id}`)).statusCode).toBe(200);
    const after = a.json<{ activeId: string }>(await a.req("GET", "/api/plan/templates"));
    expect(after.activeId).toBe("life-stage");
  });

  it("rejects answers that make no sense", async () => {
    expect(
      (await a.req("POST", "/api/plan/templates", { ...answers, tolerableFallPct: 500 })).statusCode,
    ).toBe(400);
  });
});

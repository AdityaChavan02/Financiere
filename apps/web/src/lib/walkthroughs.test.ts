import { describe, expect, it } from "vitest";
import {
  advance,
  emptyWalkState,
  eventFor,
  nextToTry,
  readState,
  start,
  stop,
  WALKTHROUGHS,
  walkthroughById,
} from "./walkthroughs";

describe("every guide is short and well formed", () => {
  it("has at most five steps, each with a sentence and a way to finish", () => {
    expect(WALKTHROUGHS.length).toBe(5);
    for (const w of WALKTHROUGHS) {
      expect(w.steps.length, w.id).toBeGreaterThan(0);
      expect(w.steps.length, w.id).toBeLessThanOrEqual(5);
      expect(new Set(WALKTHROUGHS.map((x) => x.id)).size).toBe(WALKTHROUGHS.length);
      for (const s of w.steps) {
        expect(s.text.length).toBeGreaterThan(5);
        expect(s.text.length, "one sentence, not an essay").toBeLessThan(120);
      }
      expect(w.finish.length).toBeGreaterThan(5);
    }
  });
});

describe("only what the server confirmed counts as an event", () => {
  it("maps real changes", () => {
    expect(eventFor("POST", "/api/accounts")).toBe("account.created");
    expect(eventFor("POST", "/api/import/commit")).toBe("import.committed");
    expect(eventFor("POST", "/api/import/intake?table=1")).toBe("import.parsed");
    expect(eventFor("PUT", "/api/budgets", { amountMinor: "50000" })).toBe("budget.set");
    expect(eventFor("POST", "/api/recurring", {})).toBe("bill.added");
    expect(eventFor("PATCH", "/api/transactions/abc", { categoryId: "c1" })).toBe("category.assigned");
    expect(eventFor("POST", "/api/transactions/abc/confirm-category", {})).toBe("category.assigned");
  });
  it("ignores look-alikes: reads, a budget of zero, clearing a category, other paths", () => {
    expect(eventFor("GET", "/api/accounts")).toBeNull();
    expect(eventFor("PUT", "/api/budgets", { amountMinor: "0" })).toBeNull();
    expect(eventFor("PUT", "/api/budgets", { amountMinor: "-5" })).toBeNull();
    expect(eventFor("PATCH", "/api/transactions/abc", { categoryId: null })).toBeNull();
    expect(eventFor("PATCH", "/api/transactions/abc", { memo: "x" })).toBeNull();
    expect(eventFor("POST", "/api/accounts/abc/archive")).toBeNull();
    expect(eventFor("DELETE", "/api/accounts")).toBeNull();
  });
});

describe("the rules of a guide", () => {
  const begin = (id: string) => start(emptyWalkState(), id);

  it("starts at the first step, and an unknown guide starts nothing", () => {
    expect(begin("add-account").active).toEqual({ id: "add-account", step: 0 });
    expect(start(emptyWalkState(), "nope").active).toBeNull();
  });

  it("a step completes only on its own signal", () => {
    let s = begin("add-account");
    s = advance(s, { type: "event", event: "account.created" }); // too early: step 0 wants a visit
    expect(s.active?.step).toBe(0);
    s = advance(s, { type: "visit", path: "/transactions" });
    expect(s.active?.step).toBe(0);
    s = advance(s, { type: "visit", path: "/accounts" });
    expect(s.active?.step).toBe(1);
  });

  it("an event for a later step does not skip ahead, and the guide finishes only on the real last event", () => {
    let s = begin("import-statement");
    s = advance(s, { type: "event", event: "import.committed" });
    expect(s.active).toEqual({ id: "import-statement", step: 0 });
    s = advance(s, { type: "visit", path: "/import" });
    s = advance(s, { type: "event", event: "import.committed" }); // step 1 wants parsed
    expect(s.active?.step).toBe(1);
    s = advance(s, { type: "event", event: "import.parsed" });
    expect(s.active?.step).toBe(2);
    s = advance(s, { type: "event", event: "import.committed" });
    expect(s.active).toBeNull();
    expect(s.done).toEqual(["import-statement"]);
    expect(s.justFinished).toBe("import-statement");
  });

  it("when the person is already on the page, that step completes at once", () => {
    const s = advance(begin("add-account"), { type: "visit", path: "/accounts" }, "/accounts");
    expect(s.active?.step).toBe(1);
    const t = advance(begin("budget"), { type: "visit", path: "/plan" }, "/plan");
    expect(t.active?.step).toBe(1);
  });

  it("a page below the target counts as being there", () => {
    expect(advance(begin("add-account"), { type: "visit", path: "/accounts/123" }).active?.step).toBe(1);
    expect(advance(begin("add-account"), { type: "visit", path: "/accountsfoo" }).active?.step).toBe(0);
  });

  it("signals do nothing when no guide is active", () => {
    const s = advance(emptyWalkState(), { type: "event", event: "account.created" });
    expect(s).toEqual(emptyWalkState());
  });

  it("can be stopped at any time and started again", () => {
    let s = advance(begin("budget"), { type: "visit", path: "/plan" });
    s = stop(s);
    expect(s.active).toBeNull();
    s = start(s, "budget");
    expect(s.active?.step).toBe(0);
  });

  it("a finished guide is remembered once, and offers the next one", () => {
    let s = begin("add-account");
    s = advance(s, { type: "visit", path: "/accounts" });
    s = advance(s, { type: "event", event: "account.created" });
    s = start(s, "add-account");
    s = advance(advance(s, { type: "visit", path: "/accounts" }), { type: "event", event: "account.created" });
    expect(s.done).toEqual(["add-account"]);
    expect(nextToTry(s)?.id).toBe("import-statement");
    const all = { ...s, done: WALKTHROUGHS.map((w) => w.id) };
    expect(nextToTry(all)).toBeNull();
  });
});

describe("what is remembered", () => {
  it("round-trips and drops anything it does not understand", () => {
    const s = { ...emptyWalkState(), done: ["add-account"], offered: true, active: { id: "budget", step: 1 } };
    expect(readState(JSON.stringify(s))).toEqual({ ...s, justFinished: null });
    expect(readState("not json")).toEqual(emptyWalkState());
    expect(readState(null)).toEqual(emptyWalkState());
    const hostile = JSON.stringify({ done: ["add-account", "<script>", 5], active: { id: "budget", step: 99 }, offered: "yes" });
    expect(readState(hostile)).toEqual({ done: ["add-account"], offered: false, active: null, justFinished: null });
    expect(readState(JSON.stringify({ active: { id: "ghost", step: 0 } })).active).toBeNull();
  });
  it("knows every guide by id", () => {
    for (const w of WALKTHROUGHS) expect(walkthroughById(w.id)).toBe(w);
  });
});

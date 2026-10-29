/**
 * Guided walkthroughs. Pure definitions and rules, no screen code, so the rules can be tested on their own.
 *
 * Design rules (they come from how people actually learn a tool):
 *  - a guide has at most five steps and each step is one small action the person can finish in a few seconds;
 *  - a step is complete ONLY when the thing really happened: the page was opened, or the server confirmed the change.
 *    Pressing "next" never completes a step, so a guide can never claim something was done that was not;
 *  - only the step the person is on can complete: an earlier or later event does not skip ahead;
 *  - a guide never blocks the app, can be stopped at any time, and can be replayed from Help.
 */

export type WalkEvent =
  | "account.created"
  | "import.parsed"
  | "import.committed"
  | "category.assigned"
  | "budget.set"
  | "bill.added";

export type StepDone = { visit: string } | { event: WalkEvent };

export interface Step {
  /** what to do, in one sentence */
  text: string;
  /** a short reason or tip, shown smaller */
  hint?: string;
  /** where "Take me there" goes */
  goTo?: string;
  done: StepDone;
}

export interface Walkthrough {
  id: string;
  title: string;
  /** what the person gets out of it, in their words */
  promise: string;
  minutes: number;
  steps: Step[];
  /** said when the last step completes */
  finish: string;
}

export const WALKTHROUGHS: readonly Walkthrough[] = [
  {
    id: "add-account",
    title: "Add your first account",
    promise: "Put one real account in, so everything else has somewhere to live.",
    minutes: 1,
    steps: [
      { text: "Open Accounts.", goTo: "/accounts", done: { visit: "/accounts" } },
      {
        text: "Add an account: a name and the balance on the day you start.",
        hint: "One account for one real bank account. You can add more later.",
        goTo: "/accounts",
        done: { event: "account.created" },
      },
    ],
    finish: "Your first account is in. Statements you import will land here.",
  },
  {
    id: "import-statement",
    title: "Bring in a bank statement",
    promise: "Turn a statement file into transactions, checked to the last rupee.",
    minutes: 2,
    steps: [
      { text: "Open Import.", goTo: "/import", done: { visit: "/import" } },
      {
        text: "Choose your statement file (Excel or CSV).",
        hint: "Nothing is saved yet. You will see every row first.",
        goTo: "/import",
        done: { event: "import.parsed" },
      },
      {
        text: "Look over the rows, then press Import.",
        hint: "If the balances do not add up, nothing is imported and we tell you which line to check.",
        goTo: "/import",
        done: { event: "import.committed" },
      },
    ],
    finish: "Imported, and every balance was checked. Your dashboard now has real numbers.",
  },
  {
    id: "categorise",
    title: "Sort a transaction into a category",
    promise: "Teach the app one habit, and it remembers it for next time.",
    minutes: 1,
    steps: [
      { text: "Open Transactions.", goTo: "/transactions", done: { visit: "/transactions" } },
      {
        text: "Pick a category for any transaction.",
        hint: "Next time the same shop turns up, it is sorted for you.",
        goTo: "/transactions",
        done: { event: "category.assigned" },
      },
    ],
    finish: "Done. The app will remember that choice for the same shop.",
  },
  {
    id: "budget",
    title: "Set a budget",
    promise: "Decide how much a category may use this month, and watch it fill up.",
    minutes: 1,
    steps: [
      { text: "Open Plan.", goTo: "/plan", done: { visit: "/plan" } },
      {
        text: "Set an amount for one category.",
        hint: "A small, honest number is better than a perfect one.",
        goTo: "/plan",
        done: { event: "budget.set" },
      },
    ],
    finish: "Your first budget is set. Home will show what is left to spend.",
  },
  {
    id: "reminder",
    title: "Never miss a bill",
    promise: "Add one bill, and you will be told before it is due.",
    minutes: 1,
    steps: [
      { text: "Open Bills.", goTo: "/bills", done: { visit: "/bills" } },
      {
        text: "Add a bill: a name, an amount and the day it is due.",
        goTo: "/bills",
        done: { event: "bill.added" },
      },
    ],
    finish: "Added. It will show up under Coming up, and the bell will warn you in time.",
  },
];

export const walkthroughById = (id: string): Walkthrough | undefined => WALKTHROUGHS.find((w) => w.id === id);

/** What the server confirmed, as an event. Only successful changes ever reach this. */
export function eventFor(method: string, path: string, body?: unknown): WalkEvent | null {
  const m = method.toUpperCase();
  const p = path.split("?")[0] ?? path;
  if (m === "POST" && p === "/api/accounts") return "account.created";
  if (m === "POST" && (p === "/api/import/parse" || p === "/api/import/intake")) return "import.parsed";
  if (m === "POST" && p === "/api/import/commit") return "import.committed";
  if (m === "POST" && /^\/api\/transactions\/[^/]+\/confirm-category$/.test(p)) return "category.assigned";
  if (m === "PATCH" && /^\/api\/transactions\/[^/]+$/.test(p)) {
    const categoryId = (body as { categoryId?: unknown } | undefined)?.categoryId;
    return typeof categoryId === "string" && categoryId !== "" ? "category.assigned" : null;
  }
  if (m === "PUT" && p === "/api/budgets") {
    const minor = (body as { amountMinor?: unknown } | undefined)?.amountMinor;
    return typeof minor === "string" && /^[1-9]\d*$/.test(minor) ? "budget.set" : null;
  }
  if (m === "POST" && p === "/api/recurring") return "bill.added";
  return null;
}

export interface WalkState {
  /** guides the person finished */
  done: string[];
  /** the person has been shown the first-launch offer and answered it */
  offered: boolean;
  /** the guide being followed, and the step the person is on */
  active: { id: string; step: number } | null;
  /** just finished: shown once as a closing message */
  justFinished: string | null;
}

export const emptyWalkState = (): WalkState => ({ done: [], offered: false, active: null, justFinished: null });

export type Signal = { type: "event"; event: WalkEvent } | { type: "visit"; path: string };

const matches = (done: StepDone, s: Signal): boolean =>
  "event" in done
    ? s.type === "event" && s.event === done.event
    : s.type === "visit" && (s.path === done.visit || s.path.startsWith(`${done.visit}/`));

/** Start (or restart) a guide at its first step. */
export function start(state: WalkState, id: string): WalkState {
  return walkthroughById(id) ? { ...state, active: { id, step: 0 }, justFinished: null } : state;
}

/** Stop following a guide. Nothing is lost: it can be started again from Help. */
export const stop = (state: WalkState): WalkState => ({ ...state, active: null, justFinished: null });

/**
 * Apply something that happened. Only the current step can complete; the step after it is then checked against the
 * page the person is already on, so "Open Accounts" completes at once when they are already there.
 */
export function advance(state: WalkState, signal: Signal, currentPath?: string): WalkState {
  const a = state.active;
  if (!a) return state;
  const w = walkthroughById(a.id);
  const step = w?.steps[a.step];
  if (!w || !step || !matches(step.done, signal)) return state;
  const nextIndex = a.step + 1;
  if (nextIndex >= w.steps.length)
    return {
      ...state,
      done: state.done.includes(w.id) ? state.done : [...state.done, w.id],
      active: null,
      justFinished: w.id,
    };
  const moved: WalkState = { ...state, active: { id: w.id, step: nextIndex } };
  // the next step may already be true (the page is open): check it against where the person is
  return currentPath ? advance(moved, { type: "visit", path: currentPath }, undefined) : moved;
}

/** The guide to offer after this one: the first not yet finished, or null when all are done. */
export function nextToTry(state: WalkState): Walkthrough | null {
  return WALKTHROUGHS.find((w) => !state.done.includes(w.id)) ?? null;
}

export function readState(raw: string | null): WalkState {
  try {
    const v = JSON.parse(raw ?? "") as Partial<WalkState>;
    const known = new Set(WALKTHROUGHS.map((w) => w.id));
    const active =
      v.active && known.has(v.active.id) && Number.isInteger(v.active.step) && v.active.step >= 0
        ? { id: v.active.id, step: v.active.step }
        : null;
    const w = active ? walkthroughById(active.id) : undefined;
    return {
      done: Array.isArray(v.done) ? v.done.filter((d): d is string => typeof d === "string" && known.has(d)) : [],
      offered: v.offered === true,
      active: active && w && active.step < w.steps.length ? active : null,
      justFinished: null,
    };
  } catch {
    return emptyWalkState();
  }
}

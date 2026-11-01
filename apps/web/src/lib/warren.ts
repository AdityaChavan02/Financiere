/**
 * Warren's conversation, shared by everything that talks to it: the pill at the bottom of the screen, the panel on the
 * right and the Warren page. One conversation lives here, so a question spoken into the pill shows up in the page and the
 * panel, and the steps Warren takes are shown as they happen. Nothing here changes money: a prepared action waits as a
 * card until the person accepts it.
 */
import type { QueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { ApiError, api } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { invalidateMoney, useAccounts, useMe } from "@/lib/queries";
import { useSimpleMode } from "@/lib/simple-mode";
import { useTheme } from "@/lib/theme";
import { type Choice, choicesOf, runUiCommands, type UiCommand } from "@/lib/ui-commands";
import { briefForSpeech, replyVoiceLanguage, speakReplies, speakReply, stopSpeaking } from "@/lib/voice";
import { resetVoiceLog, vlog } from "@/lib/voice-log";
import { spokenConfirmation } from "@/lib/voice-confirm";

export interface Proposal {
  runId: string;
  action: string;
  description: string;
  riskClass: string;
  input: Record<string, unknown>;
}

export interface Turn {
  role: "user" | "assistant";
  text: string;
  proposals?: Proposal[];
  looked?: string[];
  /** "Did you mean ...?": the message that was asked and the meanings to choose from */
  choices?: Choice[];
  asked?: string;
  failed?: boolean;
  resolved?: Record<string, "confirmed" | "rejected" | "failed">;
}

export interface Step {
  id: number;
  action: string;
  state: "doing" | "done" | "failed" | "waiting";
}

interface State {
  turns: Turn[];
  conversationId: string | undefined;
  busy: boolean;
  /** What Warren is doing for the question in flight, in order; cleared when the answer arrives. */
  steps: Step[];
  /** The words being heard right now, while someone is speaking. */
  heard: string;
}

let state: State = { turns: [], conversationId: undefined, busy: false, steps: [], heard: "" };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useWarrenState = (): State =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
export const setHeard = (text: string) => set({ heard: text });

const EMPTY: State = { turns: [], conversationId: undefined, busy: false, steps: [], heard: "" };
/** Whose conversation this is: undefined until a person is known, null when nobody is signed in. */
let conversationOwner: string | null | undefined;

/**
 * The conversation belongs to the person who had it. When a different person is signed in (or nobody is), whatever was said, the
 * cards, the steps and the words being heard are dropped on the spot, whichever way the sign-out happened (menu, expired session,
 * a new household created in the same window). Nothing of one person's conversation is ever drawn for another.
 */
export function followSignedInPerson(id: string | null): void {
  if (conversationOwner === id) return;
  const had = conversationOwner !== undefined;
  conversationOwner = id;
  if (!had) return;
  inFlight?.abort();
  stopSpeaking();
  resetVoiceLog();
  state = EMPTY;
  // the screens that are showing the old conversation are told once this render is over
  queueMicrotask(() => {
    for (const l of listeners) l();
  });
}

export const LOOKED: Record<string, string> = {
  "home.overview": "This month's overview",
  "report.dashboard": "Net worth and trends",
  "budget.status": "Budgets",
  "category.list": "Categories",
  "goal.list": "Goals",
  "pot.list": "Pots",
  "plan.get": "Your plan",
  "transaction.search": "Transactions",
  "account.list": "Accounts",
  "bills.upcoming": "Bills",
  "bills.summary": "Bills",
  "insight.list": "Insights",
  "search.semantic": "Search by meaning",
};

const READS = /^(list|get|search|status|summary|upcoming|overview|dashboard|semantic)$/;
/** An action's name as a short line of what Warren is doing: "Looking at Goals", "Preparing a payment record". */
export function stepLabel(action: string, state: Step["state"]): string {
  const [subject = "", verb = ""] = action.split(".");
  const what = LOOKED[action] ?? subject.replace(/_/g, " ");
  if (READS.test(verb))
    return state === "doing" ? `Looking at ${what.toLowerCase()}` : `Looked at ${what.toLowerCase()}`;
  if (state === "waiting") return `Prepared ${what.toLowerCase()}: waiting for your yes`;
  return state === "doing"
    ? `Preparing ${what.toLowerCase()}`
    : state === "failed"
      ? `Could not do ${what.toLowerCase()}`
      : `Prepared ${what.toLowerCase()}`;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Context {
  navigate: ReturnType<typeof useNavigate>;
  setTheme: ReturnType<typeof useTheme>["setChoice"];
  setSimple: ReturnType<typeof useSimpleMode>["setSimple"];
  screenLanguage: string;
  currencyOf: (accountId: unknown) => string | null;
  qc: QueryClient;
}

async function readStream(
  res: Response,
  onEvent: (e: { type: string } & Record<string, unknown>) => void,
): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("no stream");
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let at = buffer.indexOf("\n");
    while (at >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line) onEvent(JSON.parse(line));
      at = buffer.indexOf("\n");
    }
  }
}

interface Answer {
  /** how the question was read: which reader answered and what it understood (for the voice log) */
  debug?: { path: string; detail?: unknown };
  conversationId: string;
  reply: string;
  proposals: Proposal[];
  actions: { action: string; status: string }[];
  commands?: UiCommand[];
}

let inFlight: AbortController | null = null;

/** Stops the question being worked on (and anything being read aloud). Nothing is lost: a card that was prepared simply waits unused. */
export function stopWarren(): void {
  inFlight?.abort();
  stopSpeaking();
}

async function send(
  message: string,
  forceIntent: string | undefined,
  ctx: Context,
  spoken: boolean,
): Promise<void> {
  if (state.busy) return;
  const text = message.trim();
  if (!text) return;
  const started = performance.now();
  inFlight = new AbortController();
  vlog("ask", { text, spoken, forced: forceIntent ?? null });
  set({
    busy: true,
    steps: [],
    heard: "",
    turns: [
      ...state.turns,
      { role: "user", text: forceIntent ? `${text} (${forceIntent.replace(/_/g, " ")})` : text },
    ],
  });
  let stepId = 0;
  let lastStepAt = 0;
  try {
    let answer: Answer | null = null;
    const res = await fetch("/api/agent/messages/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Financer-CSRF": "1" },
      credentials: "same-origin",
      signal: inFlight.signal,
      body: JSON.stringify({
        message: text,
        conversationId: state.conversationId,
        ...(forceIntent ? { forceIntent } : {}),
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string } };
      throw new ApiError(
        res.status,
        body.error?.code ?? "request_failed",
        body.error?.message ?? "Request failed",
      );
    }
    await readStream(res, (e) => {
      if (e.type === "step") {
        const action = String(e.action);
        const st = e.state as Step["state"];
        lastStepAt = Date.now();
        const steps = [...state.steps];
        const open = steps.findIndex((s) => s.action === action && s.state === "doing");
        if (st === "doing" || open < 0) steps.push({ id: ++stepId, action, state: st });
        else steps[open] = { ...(steps[open] as Step), state: st };
        set({ steps });
        vlog("step", { action, state: st, afterMs: Math.round(performance.now() - started) });
      } else if (e.type === "done") answer = e.turn as Answer;
      else if (e.type === "error") throw new Error(String(e.message));
    });
    if (!answer) throw new Error("No answer came back");
    const r: Answer = answer;
    // a step that finished a moment ago stays on screen long enough to be read
    const since = Date.now() - lastStepAt;
    if (lastStepAt && since < 450) await wait(450 - since);
    vlog("answer", {
      reply: r.reply.slice(0, 500),
      debug: r.debug ?? null,
      proposals: r.proposals.length,
      actions: r.actions.map((x) => `${x.action}:${x.status}`),
      ms: Math.round(performance.now() - started),
    });
    const looked = [...new Set(r.actions.filter((a) => a.status === "succeeded").map((a) => a.action))];
    const reply = r.reply || "I did not have anything to add.";
    set({
      conversationId: r.conversationId,
      turns: [
        ...state.turns,
        {
          role: "assistant",
          text: reply,
          proposals: r.proposals,
          looked,
          choices: choicesOf(r.commands),
          asked: text,
        },
      ],
    });
    runUiCommands(r.commands, { navigate: ctx.navigate, setTheme: ctx.setTheme, setSimple: ctx.setSimple });
    // the answer is read aloud when "Speak replies" is on (it is, until the person turns it off)
    const voiceLanguage = replyVoiceLanguage(ctx.screenLanguage);
    if (speakReplies() && voiceLanguage) {
      // the first sentences, and a card's own question; the rest is on the screen
      const aloud =
        voiceLanguage === "en"
          ? `${briefForSpeech(reply)} ${spokenConfirmation(r.proposals ?? [], (p) => ctx.currencyOf(p.input.accountId))}`.trim()
          : briefForSpeech(reply);
      vlog("speak", { text: aloud.slice(0, 300) });
      void speakReply(aloud, voiceLanguage).catch(() => undefined);
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      vlog("ask_stopped", { afterMs: Math.round(performance.now() - started) });
      set({ turns: [...state.turns, { role: "assistant", text: "Stopped. Nothing was changed." }] });
      return;
    }
    vlog("ask_error", {
      message: err instanceof Error ? err.message : String(err),
      afterMs: Math.round(performance.now() - started),
    });
    set({
      turns: [
        ...state.turns,
        {
          role: "assistant",
          failed: true,
          text:
            err instanceof ApiError && err.status === 429
              ? "That is a lot of questions at once. Give it a moment and try again."
              : `I could not answer that: ${err instanceof Error ? err.message : "something went wrong"}`,
        },
      ],
    });
  } finally {
    inFlight = null;
    set({ busy: false, steps: [] });
  }
}

async function decide(
  runId: string,
  verb: "confirm" | "reject",
  qc: QueryClient,
): Promise<{ ok: boolean; error?: string }> {
  const mark = (v: "confirmed" | "rejected" | "failed") =>
    set({
      turns: state.turns.map((t) =>
        t.proposals?.some((p) => p.runId === runId)
          ? { ...t, resolved: { ...(t.resolved ?? {}), [runId]: v } }
          : t,
      ),
    });
  try {
    const r = await api<{ status: string; error?: string }>(`/api/actions/runs/${runId}/${verb}`, {
      method: "POST",
    });
    if (verb === "reject") {
      mark("rejected");
      return { ok: true };
    }
    if (r.status !== "succeeded") {
      mark("failed");
      return { ok: false, error: r.error };
    }
    mark("confirmed");
    await invalidateMoney(qc);
    return { ok: true };
  } catch (e) {
    mark("failed");
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}

/** Warren, for a component: the shared conversation, and what to do with it. */
export function useWarren(qc: QueryClient) {
  const navigate = useNavigate();
  const theme = useTheme();
  const simple = useSimpleMode();
  const accounts = useAccounts();
  const screenLanguage = useLanguage();
  const me = useMe();
  // a person with no session has no conversation; until the sign-in check answers, nothing is changed
  if (!me.isPending) followSignedInPerson(me.data?.user.id ?? null);
  const s = useWarrenState();
  const ctx: Context = {
    navigate,
    setTheme: theme.setChoice,
    setSimple: simple.setSimple,
    screenLanguage,
    currencyOf: (id) => accounts.data?.find((a) => a.id === id)?.currency ?? null,
    qc,
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: ctx is rebuilt every render and read at call time
  const ask = useCallback(
    (message: string, opts: { forceIntent?: string; spoken?: boolean } = {}) =>
      send(message, opts.forceIntent, ctx, opts.spoken === true),
    [navigate, theme.setChoice, simple.setSimple, screenLanguage, accounts.data],
  );
  return {
    ...s,
    ask,
    decide: (runId: string, verb: "confirm" | "reject") => decide(runId, verb, qc),
    stop: stopWarren,
    newChat: () => set({ turns: [], conversationId: undefined, steps: [], heard: "" }),
    load: (id: string, turns: Turn[]) => set({ conversationId: id, turns }),
  };
}

/**
 * Built-in answers: an `LlmClient` that needs no language model.
 *
 * It reads the person's question, picks the read actions that answer it, and writes a short reply from what
 * they return. Because it is just another client, it goes through exactly the same pipeline as a real model:
 * the same registry, the same permissions, and anything that would change data is only a proposal.
 *
 * It understands a few dozen phrasings of the questions people ask most. Anything else gets an honest "I can
 * answer these" list, so nobody is left guessing what to type.
 */
import { decide, INTENT_LABELS, type IntentModel } from "./intent-model.js";
import { type Plan, planFor } from "./intent-map.js";
import { isManipulative, REFUSAL } from "./guard.js";
import { type Learned, matchLearned } from "./learned.js";
import { type DataQuery, composeData, looksLikeDataQuestion, parseDataQuery, readsFor, widenReads } from "./data-questions.js";
import { type Lookups, runWrite } from "./runners.js";
import { addDays, DEFAULT_CURRENCY, endOfMonth, exponentOf, parseMinor, startOfMonth, todayIn } from "@financer/core";
import type { ChatMessage, LlmClient, LlmReply, ToolCall, ToolSpec } from "./llm.js";

type Json = Record<string, unknown>;

const call = (name: string, args: Json = {}): ToolCall => ({
  id: `local_${name}_${Math.random().toString(36).slice(2, 8)}`,
  type: "function",
  function: { name: name.replace(".", "__"), arguments: JSON.stringify(args) },
});

function money(minor: unknown, currency: string): string {
  const n = Number(BigInt(String(minor ?? "0"))) / 10 ** exponentOf(currency);
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(n);
}

/** The date the app told the assistant it is, so the answer never depends on the server's own clock or zone. */
function todayFrom(messages: ChatMessage[]): string {
  const sys = messages.find((m) => m.role === "system")?.content ?? "";
  return /Today is (\d{4}-\d{2}-\d{2})/.exec(sys)?.[1] ?? todayIn();
}

function currencyFrom(messages: ChatMessage[]): string {
  const sys = messages.find((m) => m.role === "system")?.content ?? "";
  return /household currency is ([A-Z]{3})/.exec(sys)?.[1] ?? DEFAULT_CURRENCY;
}

function lastUser(messages: ChatMessage[]): { text: string; index: number } {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === "user") return { text: m.content, index: i };
  }
  return { text: "", index: -1 };
}

/** The questions Warren asks when a detail of a request is missing (see runners.ts). */
const MISSING_DETAIL =
  /^(?:Which category is the budget for|How much a month for|How much was it|Which category should|Which bill|You have no bills|What should the (?:category|tag) be called|What is the merchant called|Which payee should the rule be for)/;

/**
 * A short answer to the question Warren just asked ("food and dining") is joined to the request it answers ("set a budget of
 * 20,000 for next month"), so the whole request is read again with the missing detail in it. A sentence that is a request of its
 * own is left alone.
 */
export function withEarlierRequest(messages: ChatMessage[], index: number, text: string): string {
  const t = text.trim();
  if (t.split(/\s+/).length > 12 || /^(?:what|how|when|which|who|open|go|show|switch|turn|stop|cancel|never ?mind|add|create|delete|set|copy|make|move|change)\b/i.test(t)) return text;
  let out = text;
  for (let i = index - 1, hops = 0; i >= 1 && hops < 3; i -= 2, hops++) {
    const asked = messages[i];
    const earlier = messages[i - 1];
    if (asked?.role !== "assistant" || asked.tool_calls?.length || !MISSING_DETAIL.test(asked.content) || earlier?.role !== "user") break;
    out = `${earlier.content} ${out}`;
  }
  return out;
}

function results(messages: ChatMessage[], after: number): Json[] {
  const out: Json[] = [];
  for (const m of messages.slice(after + 1)) {
    if (m.role !== "tool") continue;
    try {
      const parsed = JSON.parse(m.content);
      if (parsed && typeof parsed === "object") out.push(parsed as Json);
    } catch {
      /* not JSON: a failure message or a "waiting for you" note */
    }
  }
  return out;
}

const HELP_SHORT = "I can answer questions about your bills, budgets, goals, plan and net worth, and add spending."; // ponytail: keep in step with HELP

const HELP = [
  "I can answer questions like these from your own records:",
  "• How much can I spend this month? / Where do I stand?",
  "• What bills are due this week?",
  "• What is my net worth?",
  "• How are my budgets doing?",
  "• How am I doing on my goals? / Which goal needs more?",
  "• What does my plan say? / When could I be financially independent?",
  "• How much did I spend on groceries last month? / on Swiggy this week? / in October?",
  "• What was my biggest expense? / my top 5 expenses last month?",
  "• When did I last pay the electricity bill? / Did I pay rent this month?",
  "• Which category do I spend the most on? / Who did I pay the most?",
  "• Compare this month with last month. / What is my balance in HDFC?",
  "• Add 450 for groceries / set a budget of 5000 for food / move the last payment to dining (I prepare it and ask you to confirm)",
  "• Open the budgets page. / Switch to dark mode.",
].join("\n");

type Period = "this month" | "last month" | "this year" | "last year";

const PERIOD_SAID: Record<Period, string> = {
  "this month": "This month you spent",
  "last month": "Last month you spent",
  "this year": "So far this year you spent",
  "last year": "Last year you spent",
};

/** The dates a spending question covers. Always whole periods (to today, for the current one), never a guess. */
function periodRange(period: Period, today: string): { from: string; to?: string } {
  const year = Number(today.slice(0, 4));
  if (period === "this year") return { from: `${year}-01-01` };
  if (period === "last year") return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  const thisMonth = startOfMonth(today as never);
  if (period === "last month") {
    const prev = addDays(thisMonth, -1);
    return { from: startOfMonth(prev), to: endOfMonth(prev) };
  }
  return { from: thisMonth };
}

type Intent =
  | { kind: "overview" }
  | { kind: "bills" }
  | { kind: "networth" }
  | { kind: "budgets" }
  | { kind: "goals" }
  | { kind: "plan" }
  | { kind: "spent_on"; term: string; period: Period | "unsupported" }
  | { kind: "add"; amountMinor: bigint; term: string }
  | { kind: "feedback"; type: "suggestion" | "error" | "question" | "improvement"; body: string }
  | { kind: "unclear"; reply: string }
  | { kind: "act"; plan: Plan; intent: string }
  | { kind: "data"; q: DataQuery }
  | { kind: "none" };

export function detectIntent(raw: string): Intent {
  const t = raw
    .toLowerCase()
    .replace(/[?.!]+$/g, "")
    .trim();
  // "I want to suggest something", "suggestion: dark mode on the charts", "report a bug: the import button is stuck"
  const fb = /\b(suggest(?:ion)?|feedback|report (?:a )?(?:bug|problem|error)|found a (?:bug|problem)|something is (?:broken|wrong)|improve(?:ment)?)\b/.exec(t);
  if (fb) {
    const after = raw.replace(/^[^:]*:\s*/s, "");
    const hasColon = raw.includes(":");
    const body = (hasColon ? after : raw.replace(/^.*?\b(?:suggest(?:ion)?|feedback)\b\s*(?:that|about|is|:)?\s*/is, "")).trim();
    const type = /bug|problem|error|broken|wrong/.test(fb[1] ?? "") ? "error" : /improve/.test(fb[1] ?? "") ? "improvement" : "suggestion";
    // "I want to suggest something" has no suggestion in it yet
    return { kind: "feedback", type, body: /^(something|an idea|a thing|something\b.*)$/i.test(body) ? "" : body };
  }
  const add =
    /\b(?:add|record|log|note)\b.*?(\d[\d,]*(?:\.\d{1,2})?)\s*(?:rs\.?|rupees|inr)?\s*(?:for|on|at|to)?\s*([a-z][a-z &'-]{1,40})?/.exec(
      t,
    );
  if (add?.[1]) {
    // the one money reader: an amount it would refuse ("1,23") is not guessed
    const amt = parseMinor(add[1], DEFAULT_CURRENCY);
    if (amt !== null && amt > 0n) return { kind: "add", amountMinor: amt, term: (add[2] ?? "").trim() };
  }
  const spent = /(?:spend|spent|spending)\b.*?\b(?:on|for|at)\s+([a-z][a-z &'-]{1,40})/.exec(t);
  if (spent?.[1]) {
    // the period can sit anywhere in the question; one that cannot be answered exactly is said so, not guessed
    const period = (/\b(?:this|last)\s+(?:month|year)\b/.exec(t)?.[0] ?? "this month") as Period;
    const other = /\b(?:today|yesterday|weeks?|quarter|fortnight|days)\b/;
    const term = spent[1]
      .replace(/\b(?:this|last)\s+(?:month|year)\b/g, "")
      .replace(new RegExp(other, "g"), "")
      .replace(/\s+/g, " ")
      .trim();
    if (term.length >= 2) return { kind: "spent_on", term, period: other.test(t) ? "unsupported" : period };
  }
  if (/\b(plan|independen|retire|financial freedom|wealth|10 years|20 years|future)\b/.test(t))
    return { kind: "plan" };
  if (/\b(net worth|networth|how much (?:do i|am i) (?:have|worth|own)|total assets|how much do i owe|what do i owe|my debts?|my liabilit)/.test(t))
    return { kind: "networth" };
  if (/\bbudget/.test(t)) return { kind: "budgets" };
  if (/\b(goal|pot|bucket|chest|saving for|savings target)\b/.test(t)) return { kind: "goals" };
  if (/\b(bill|due|upcoming|subscription|emi|premium|overdue)\b/.test(t)) return { kind: "bills" };
  if (
    /\b(left to spend|can i spend|safe to spend|overview|where do i stand|how am i doing|this month|summary|status|spent|income)\b/.test(
      t,
    )
  )
    return { kind: "overview" };
  return { kind: "none" };
}

// the questions the built-in answers can run themselves; every other intent is only named back to the person
export const READS: Record<string, Intent> = {
  net_worth: { kind: "networth" },
  left_to_spend: { kind: "overview" },
  upcoming_bills: { kind: "bills" },
  bills_summary: { kind: "bills" },
  budget_status: { kind: "budgets" },
  goals_list: { kind: "goals" },
  plan_outlook: { kind: "plan" },
};

/**
 * What the decision model makes of a sentence the rules did not understand. A question it is sure of is answered; anything
 * else is named back or asked about, never run: a change to money is only ever prepared from the rules' own reading, with
 * the amount in the sentence, and still waits for a tap.
 */
export async function modelIntent(model: IntentModel, text: string, opts: { force?: string; learned?: Learned[] } = {}): Promise<Intent> {
  // the person said what they meant (a tap on "did you mean"), or the household taught this wording before: that decides
  const taught = opts.force ?? (opts.learned?.length ? await matchLearned(model, opts.learned, text) : null);
  const d = taught ? ({ kind: "act", intent: taught } as const) : decide(model, await model.rank(text));
  if (d.kind === "act") {
    if (d.intent === "help_what_can_you_do") return { kind: "unclear", reply: HELP };
    const run = READS[d.intent];
    if (run) return run;
    const plan = planFor(d.intent, text);
    if (plan) return { kind: "act", plan, intent: d.intent };
    return {
      kind: "unclear",
      reply: `I understood that as ${INTENT_LABELS[d.intent] ?? d.intent}, but I cannot do that from here yet. ${HELP_SHORT}`,
    };
  }
  if (d.kind === "ask") {
    const label = (i: string) => INTENT_LABELS[i] ?? i;
    return {
      kind: "act",
      intent: "__ask",
      plan: {
        kind: "help",
        command: { type: "choices", options: d.options.map((i) => ({ intent: i, label: label(i) })) },
        reply: `Did you mean ${label(d.options[0])}, or ${label(d.options[1])}?`,
      },
    };
  }
  return { kind: "none" };
}

export class LocalIntentClient implements LlmClient {
  readonly model = "built-in answers";
  /** What the last question was read as, for the diagnostics log: which reader answered and how it understood the question. */
  lastDecision: { path: string; detail?: unknown } = { path: "none" };

  constructor(
    private readonly decisions: IntentModel | null = null,
    private readonly lookups: Lookups | null = null,
    private readonly learning: { force?: string; learned?: Learned[] } = {},
  ) {}

  async chat(messages: ChatMessage[], _tools: ToolSpec[]): Promise<LlmReply> {
    const { text: said, index } = lastUser(messages);
    const text = withEarlierRequest(messages, index, said);
    const seen = results(messages, index);
    let intent = detectIntent(text);
    // a request to switch the rules off, to send data out, or to empty the household is refused before anything reads it.
    // A suggestion only writes a note (it needs a confirm card and changes no data), so its words are kept as text
    if (intent.kind !== "feedback" && isManipulative(text)) return { content: REFUSAL, toolCalls: [] };
    // a question about the household's own records ("how much did I spend on Swiggy last week", "my biggest expense in October")
    // is read into a query and answered from them: it comes before the fixed questions, which would only name a topic back
    const asked = this.lookups && intent.kind !== "feedback" && intent.kind !== "add" ? await dataQueryFor(text, this.lookups) : null;
    if (asked) {
      this.lastDecision = { path: "data", detail: { metric: asked.metric, direction: asked.direction, terms: asked.terms, category: asked.category?.name, account: asked.account?.name, period: asked.period?.label, from: asked.period?.from, to: asked.period?.to } };
      intent = { kind: "data", q: asked };
    }
    // "dark mode" and "light theme" say which one they mean: they are not left to the decision model, which confuses the two
    const themeSaid = /\b(?:dark|night)\s*(?:mode|theme)\b/i.test(text) ? "dark_mode" : /\blight\s*(?:mode|theme)\b/i.test(text) ? "light_mode" : null;
    const themePlan = themeSaid ? planFor(themeSaid, text) : null;
    if (themeSaid && themePlan && intent.kind !== "feedback") intent = { kind: "act", plan: themePlan, intent: themeSaid };
    // the rules only read English and read a word, not a request ("open the bills page" mentions bills): so the decision model
    // decides first for screens, settings and help; the rules keep what needs details taken from the sentence; and the model
    // answers whatever the rules did not understand
    if (this.decisions && intent.kind !== "feedback" && intent.kind !== "data" && !themePlan) {
      const m = await modelIntent(this.decisions, text, this.learning);
      // ("i spent 450 on coffee" has the words of a question about spending, but it is a record of spending)
      const readKinds = ["overview", "bills", "networth", "budgets", "goals", "plan", "spent_on"];
      if (m.kind === "act" && (m.plan.kind === "go" || m.plan.kind === "ui" || m.plan.kind === "help")) intent = m;
      // a request to change something is not a question, however many question-words the rules found in it
      else if (m.kind === "act" && m.plan.kind === "write" && readKinds.includes(intent.kind)) intent = m;
      else if (intent.kind === "none") intent = m;
    }
    // for the diagnostics log: which reader is answering, and how it read the question
    if (intent.kind !== "data") this.lastDecision = { path: intent.kind, ...(intent.kind === "act" ? { detail: { intent: intent.intent, plan: intent.plan.kind } } : {}) };
    const today = todayFrom(messages);
    const month = today.slice(0, 7);

    // a suggestion or problem report: Warren writes it down, the person confirms, and it is kept on this computer
    if (intent.kind === "feedback") {
      const waiting = messages.slice(index + 1).some((m) => m.role === "tool" && m.content.startsWith("Not executed yet"));
      if (waiting)
        return {
          content: "I have written that down. Check the card below and confirm it if it is right. It is kept on this computer and nothing is sent.",
          toolCalls: [],
        };
      if (intent.body.length < 8)
        return {
          content: "Tell me your suggestion or the problem in one message, for example: suggestion: show the balance on the account cards. I will write it down for you to confirm.",
          toolCalls: [],
        };
      return {
        content: "",
        toolCalls: [call("feedback.submit", { kind: intent.type, message: intent.body.slice(0, 2000), via: "warren" })],
      };
    }

    // a plan from the decision model: a command for the screen first (opening a page, a theme, a language), then the words
    if (intent.kind === "act") {
      const toolMessages = messages.slice(index + 1).filter((m) => m.role === "tool");
      const done = toolMessages.length > 0;
      // a change the person asked for in words: fill in the details from the sentence and the household's lists, then prepare
      // the action as a card; a missing detail is asked for, and anything the runners do not cover opens its page
      if (intent.plan.kind === "write" && this.lookups) {
        if (!done) {
          const out = await runWrite(intent.intent, text, this.lookups);
          if (out && "call" in out) return { content: out.say, toolCalls: [call(out.call.name, out.call.args as Json)] };
          if (out && "ask" in out) return { content: out.ask, toolCalls: [] };
        } else {
          const prepared = [...messages].reverse().find((m) => m.role === "assistant" && m.tool_calls?.length);
          if (toolMessages.some((m) => m.content.startsWith("Not executed yet")))
            return { content: `${prepared?.content ?? "I have prepared that."} Check the card below and confirm it if it is right. Nothing is saved until you do.`, toolCalls: [] };
          const failed = toolMessages.find((m) => m.content.startsWith("Failed"));
          if (failed) return { content: `I could not prepare that: ${failed.content.replace(/^Failed: /, "")}`, toolCalls: [] };
          if (prepared?.content) return { content: prepared.content, toolCalls: [] };
        }
      }
      if (intent.plan.command && !done)
        return { content: "", toolCalls: [call("ui.command", intent.plan.command as unknown as Json)] };
      return { content: intent.plan.reply, toolCalls: [] };
    }

    // first look: ask for the data
    if (seen.length === 0 && !messages.slice(index + 1).some((m) => m.role === "tool")) {
      switch (intent.kind) {
        case "overview":
        case "bills":
          return { content: "", toolCalls: [call("home.overview")] };
        case "networth":
          return { content: "", toolCalls: [call("report.dashboard")] };
        case "budgets":
          return { content: "", toolCalls: [call("budget.status", { month }), call("category.list")] };
        case "goals":
          return { content: "", toolCalls: [call("pot.list"), call("goal.list")] };
        case "plan":
          return { content: "", toolCalls: [call("plan.get", { months: 120 })] };
        case "spent_on": {
          if (intent.period === "unsupported")
            return {
              content:
                "I can add that up for this month, last month, this year or last year. Which one do you mean?",
              toolCalls: [],
            };
          const range = periodRange(intent.period, today);
          return {
            content: "",
            toolCalls: [
              call("transaction.search", { q: intent.term, from: range.from, to: range.to, limit: 500 }),
            ],
          };
        }
        case "data":
          return { content: "", toolCalls: readsFor(intent.q).map((r) => call(r.name, r.args)) };
        case "add":
          return { content: "", toolCalls: [call("account.list")] };
        case "unclear":
          return { content: intent.reply, toolCalls: [] };
        default:
          return { content: HELP, toolCalls: [] };
      }
    }

    // the add flow needs the accounts first, then makes a proposal
    if (intent.kind === "add") {
      const acc = seen.find((r) => Array.isArray((r as Json).accounts));
      const waiting = messages
        .slice(index + 1)
        .some((m) => m.role === "tool" && m.content.startsWith("Not executed yet"));
      if (waiting) {
        return {
          content: `I have prepared that. Check the card below and confirm it if it is right. Nothing is saved until you do.`,
          toolCalls: [],
        };
      }
      const failed = messages
        .slice(index + 1)
        .find((m) => m.role === "tool" && m.content.startsWith("Failed"));
      if (failed)
        return {
          content: `I could not prepare that: ${failed.content.replace(/^Failed: /, "")}`,
          toolCalls: [],
        };
      const accounts = ((acc?.accounts as Json[] | undefined) ?? []).filter(
        (a) => !a.archived && (a.kind === "bank" || a.kind === "cash" || a.kind === "credit_card"),
      );
      const first = accounts[0];
      if (!first)
        return { content: "Add an account first, then I can record spending in it.", toolCalls: [] };
      return {
        content: "",
        toolCalls: [
          call("transaction.create", {
            accountId: first.id,
            postedOn: today,
            amountMinor: (-intent.amountMinor).toString(),
            payee: intent.term ? intent.term.replace(/\b\w/g, (c) => c.toUpperCase()) : "",
            memo: "Added by the assistant",
          }),
        ],
      };
    }

    if (intent.kind === "data") {
      // nothing in the dates asked: look at everything on record too, once, so the answer can say when it last happened
      const more = widenReads(intent.q, seen);
      if (more) return { content: "", toolCalls: more.map((r) => call(r.name, r.args)) };
      return { content: composeData(intent.q, seen, currencyFrom(messages), today), toolCalls: [] };
    }
    return { content: compose(intent, seen, currencyFrom(messages)), toolCalls: [] };
  }
}

function compose(intent: Intent, seen: Json[], fallbackCurrency: string): string {
  const find = (key: string) => seen.find((r) => key in r);
  const home = find("overview") as
    | {
        currency: string;
        overview: {
          receivedMinor: string;
          spentMinor: string;
          totalSpentMinor?: string;
          savedMinor: string;
          leftToSpendMinor: string;
          stillToPayMinor: string;
          basis: string;
          overdueCount: number;
        };
        comingUp: {
          windows: Record<string, { payMinor: string; receiveMinor: string; count: number }>;
          items: { name: string; dueOn: string; amountMinor: string; currency: string; inDays: number }[];
        };
        insights: { title: string }[];
      }
    | undefined;

  if (intent.kind === "overview" && home) {
    const c = home.currency;
    const o = home.overview;
    const lines = [
      `So far this month you have received ${money(o.receivedMinor, c)} and spent ${money(o.totalSpentMinor ?? o.spentMinor, c)} in all.`,
      o.basis === "budget"
        ? `You have ${money(o.leftToSpendMinor, c)} left to spend from your budgets, after ${money(o.spentMinor, c)} spent in them and ${money(o.stillToPayMinor, c)} of their bills still to pay.`
        : `After ${money(o.stillToPayMinor, c)} of bills still to pay, you have ${money(o.leftToSpendMinor, c)} left to spend (set a budget for a firmer number).`,
    ];
    if (o.overdueCount > 0)
      lines.push(`${o.overdueCount} bill${o.overdueCount === 1 ? " is" : "s are"} overdue.`);
    const next = home.insights.slice(0, 2).map((i) => `• ${i.title}`);
    if (next.length) lines.push("Worth knowing:", ...next);
    return lines.join("\n");
  }
  if (intent.kind === "bills" && home) {
    const c = home.currency;
    const w = home.comingUp.windows.d7;
    const items = home.comingUp.items.filter((i) => i.inDays <= 7).slice(0, 6);
    if (items.length === 0)
      return `Nothing is due in the next 7 days. Over 30 days you have ${money(home.comingUp.windows.d30?.payMinor, c)} to pay.`;
    return [
      `${w?.count ?? items.length} payment${(w?.count ?? items.length) === 1 ? "" : "s"} in the next 7 days, ${money(w?.payMinor, c)} to pay:`,
      ...items.map(
        (i) =>
          `• ${i.name}: ${money(i.amountMinor, i.currency)} ${i.inDays === 0 ? "today" : i.inDays === 1 ? "tomorrow" : `in ${i.inDays} days`}`,
      ),
    ].join("\n");
  }
  if (intent.kind === "networth") {
    const d = find("netWorth") as
      | { currency: string; netWorth: { netMinor: string; assetsMinor: string; liabilitiesMinor: string } }
      | undefined;
    if (d)
      return `Your net worth is ${money(d.netWorth.netMinor, d.currency)}: ${money(d.netWorth.assetsMinor, d.currency)} of assets less ${money(d.netWorth.liabilitiesMinor, d.currency)} you owe.`;
  }
  if (intent.kind === "budgets") {
    const b = find("lines") as
      | {
          currency: string;
          lines: { categoryId: string; spentMinor: string; availableMinor: string; status: string }[];
          summary: { budgetedMinor: string; spentOnBudgetedMinor: string };
        }
      | undefined;
    const cats =
      (find("categories") as { categories: { id: string; name: string }[] } | undefined)?.categories ?? [];
    if (b) {
      if (b.lines.length === 0)
        return "You have no budgets set for this month yet. Open Plan, then Monthly budget, to add one.";
      const name = (id: string) => cats.find((c) => c.id === id)?.name ?? "A category";
      const hot = b.lines.filter((l) => l.status !== "ok");
      const out = [
        `You have budgeted ${money(b.summary.budgetedMinor, b.currency)} and spent ${money(b.summary.spentOnBudgetedMinor, b.currency)} of it.`,
      ];
      if (hot.length === 0) out.push("Every category is on track.");
      else
        out.push(
          "Needs attention:",
          ...hot
            .slice(0, 5)
            .map(
              (l) =>
                `• ${name(l.categoryId)}: ${money(l.spentMinor, b.currency)} of ${money(l.availableMinor, b.currency)} (${l.status === "over" ? "over" : "nearly used"})`,
            ),
        );
      return out.join("\n");
    }
  }
  if (intent.kind === "goals") {
    const p = find("pots") as
      | {
          pots: {
            name: string;
            goalName: string;
            state: string;
            extraPerMonthMinor: string;
            currency: string;
          }[];
        }
      | undefined;
    const g = find("goals") as { goals: { name: string; percent: number; status: string }[] } | undefined;
    const out: string[] = [];
    if (g?.goals.length)
      out.push(
        ...g.goals.slice(0, 5).map((x) => `• ${x.name}: ${x.percent}% (${x.status.replace("_", " ")})`),
      );
    const need = (p?.pots ?? []).filter((x) => x.state === "behind" || x.state === "overdue").slice(0, 3);
    if (need.length)
      out.push(
        "Needs more effort:",
        ...need.map(
          (x) => `• ${x.name} in ${x.goalName}: ${money(x.extraPerMonthMinor, x.currency)} more a month`,
        ),
      );
    return out.length ? out.join("\n") : "You have no goals yet. Open Plan, then Goals, to start one.";
  }
  if (intent.kind === "plan") {
    const r = find("plan") as
      | {
          currency: string;
          plan: {
            horizonLabel: string;
            independence: {
              yearsAtCurrentPace: number | null;
              monthlyNeededMinor: string;
              progressPct: number;
            };
            steps: { title: string }[];
          };
        }
      | undefined;
    if (r) {
      const i = r.plan.independence;
      const pace =
        i.yearsAtCurrentPace === null
          ? "not within 75 years at the current pace"
          : i.yearsAtCurrentPace === 0
            ? "already there"
            : `in about ${i.yearsAtCurrentPace} years at the current pace`;
      return [
        `For a ${r.plan.horizonLabel} view: financial independence is ${pace}.`,
        `Saving about ${money(i.monthlyNeededMinor, r.currency)} a month would get you there by then.`,
        r.plan.steps.length
          ? ["First steps:", ...r.plan.steps.slice(0, 3).map((s) => `• ${s.title}`)].join("\n")
          : "",
        "This is an illustration from your own figures, not personalised investment advice. The full plan is under Plan, then Roadmap.",
      ]
        .filter(Boolean)
        .join("\n");
    }
  }
  if (intent.kind === "spent_on") {
    const t = find("transactions") as
      | { transactions: { amountMinor: string; isTransfer: boolean }[] }
      | undefined;
    if (t) {
      const out = t.transactions.filter((x) => !x.isTransfer && BigInt(x.amountMinor) < 0n);
      const total = out.reduce((s, x) => s + -BigInt(x.amountMinor), 0n);
      const said = PERIOD_SAID[intent.period === "unsupported" ? "this month" : intent.period];
      if (out.length === 0)
        return `I found nothing matching "${intent.term}" ${said.replace(/ you spent$/, "").toLowerCase()}.`;
      // a full page back means there may be more than were added up
      const atLeast = t.transactions.length >= 500 ? "at least " : "";
      return `${said} ${atLeast}${money(total.toString(), fallbackCurrency)} across ${out.length} transaction${out.length === 1 ? "" : "s"} matching "${intent.term}".`;
    }
  }
  return `I could not find that in your records. Try one of these:\n${HELP.split("\n").slice(1).join("\n")}`;
}

export { HELP as LOCAL_HELP };

/** The household's lists, read once per question, and the sentence read against them. */
async function dataQueryFor(text: string, lk: Lookups): Promise<DataQuery | null> {
  // cheap first: most sentences are not questions about records, and then the household's lists are not even read
  if (!looksLikeDataQuestion(text)) return null;
  const [cats, accts] = await Promise.all([lk.categories(), lk.accounts()]);
  return parseDataQuery(text, lk.today, cats, accts);
}

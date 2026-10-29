/**
 * The decision model's runtime: reads a sentence in English, Hindi, Marathi or Hinglish and says which of the product's
 * intents it most likely is, with a confidence. It runs on this computer (multilingual-e5-small, MIT, on onnxruntime) and
 * sends nothing anywhere. The small trained layer on top is `intent-head.json`, written by `tools/intent/train.mjs`.
 *
 * It only ever ranks. Whether to act is decided by the caller from the confidence: above the bar a question is answered,
 * between the bar and the floor the person is asked "did you mean A or B?", below it nothing is guessed. Anything that
 * changes money still waits for a tap on a confirm card whatever this says.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import head from "./intent-head.json" with { type: "json" };
import { wordReader, type WordHead } from "./words.js";

export interface Ranked {
  intent: string;
  p: number;
}

export interface IntentModel {
  /** The three most likely intents, most likely first. Never throws: an unreadable sentence ranks as "none". */
  rank(text: string): Promise<Ranked[]>;
  /** The sentence's vector (unit length), for comparing meanings; absent for stand-ins that do not give one. */
  embed?(text: string): Promise<ArrayLike<number>>;
  /** Confidence at or above which the top intent is trusted. */
  readonly bar: number;
  /** A second intent at or above this makes the question ambiguous rather than unknown. */
  readonly floor: number;
}

export type Encode = (text: string) => Promise<ArrayLike<number>>;

/** What each intent means in the person's words, for "did you mean ...?" and "I understood this as ...". */
export const INTENT_LABELS: Record<string, string> = {
  account_balance: "the balance of your accounts",
  add_bill: "adding a bill reminder",
  add_expense: "adding an expense",
  add_income: "adding income",
  bills_summary: "a summary of your bills",
  budget_status: "how your budgets are doing",
  business_overview: "your business overview",
  copy_budget: "copying a budget",
  create_account: "creating an account",
  create_category: "creating a category",
  create_goal: "creating a savings goal",
  create_rule: "creating a rule",
  create_tag: "creating a tag",
  dark_mode: "switching to the dark theme",
  delete_transaction: "deleting a transaction",
  find_transaction: "finding a payment",
  go_accounts: "opening your accounts",
  go_bills: "opening your bills",
  go_categories: "opening your categories",
  go_dashboard: "opening the home screen",
  go_help: "opening help",
  go_import: "importing a statement",
  go_insights: "opening your insights",
  go_investments: "opening your investments",
  go_plan: "opening your plan",
  go_reports: "opening your reports",
  go_settings: "opening settings",
  go_transactions: "opening your transactions",
  goal_pledge: "adding money to a goal",
  goals_list: "how your goals are going",
  help_import: "help with importing",
  help_privacy: "how your data is kept private",
  help_what_can_you_do: "what I can do",
  insights: "your insights",
  investments_summary: "how your investments are doing",
  left_to_spend: "how much is left to spend",
  light_mode: "switching to the light theme",
  mark_bill_paid: "marking a bill as paid",
  move_budget: "moving money between budgets",
  net_worth: "your net worth",
  plan_outlook: "your long-term plan",
  recategorise: "changing a category",
  record_trade: "recording a trade",
  recurring_list: "your repeating payments",
  send_suggestion: "sending a suggestion or problem",
  set_account_value: "updating an account value",
  set_budget: "setting a budget",
  set_price: "updating a price",
  sinking_fund: "a saving-up fund",
  skip_bill: "skipping a bill",
  spent_on: "how much you spent on something",
  split_transaction: "splitting a transaction",
  transfer_money: "moving money between accounts",
  upcoming_bills: "your upcoming bills",
  voice_off: "turning the voice off",
  backup_data: "making a backup",
  create_merchant: "adding a merchant",
  detect_recurring: "finding your repeating payments",
  export_data: "exporting your data",
  fx_rates: "your exchange rates",
  go_alerts: "opening your alerts",
  go_assistant: "opening the assistant",
  go_board: "opening the board",
  go_business: "opening your business books",
  go_documents: "opening your documents",
  go_family: "opening your family page",
  go_holdings: "opening your holdings",
  go_organise: "opening tags and merchants",
  go_policies: "opening your policies",
  go_properties: "opening your properties",
  go_rules: "opening your rules",
  invoice_list: "your invoices",
  investments_realized: "the profit you have booked",
  language_change: "changing the language",
  loan_schedule: "your loan schedule",
  rule_history: "what your rules have changed",
  run_rules: "running your rules",
  set_fx_rate: "setting an exchange rate",
  set_holding_rate: "setting an interest rate",
  settle_pending: "settling pending payments",
  simple_mode: "switching simple mode",
  transfer_pairing: "matching your transfers",
  voice_on: "turning the voice on",
  board_view: "your board summary",
  none: "something I can't do",
};

const W = head.W as number[][];
const B = head.b as number[];
const CLASSES = head.classes as string[];

/** The encoder layer's probabilities for an embedding: softmax over the trained layer. */
function encoderProbs(v: ArrayLike<number>): number[] {
  const z = new Array<number>(CLASSES.length);
  let max = -Infinity;
  for (let k = 0; k < CLASSES.length; k++) {
    const w = W[k] as number[];
    let s = 0;
    for (let i = 0; i < v.length; i++) s += (w[i] as number) * (v[i] as number);
    z[k] = s * head.scale + (B[k] as number);
    if ((z[k] as number) > max) max = z[k] as number;
  }
  let sum = 0;
  const ex = z.map((x) => {
    const e = Math.exp(x - max);
    sum += e;
    return e;
  });
  return ex.map((e) => e / sum);
}

const WORDS = "words" in head ? wordReader(head.words as WordHead) : null;

/** The ranking from an embedding and the sentence: the encoder layer and the word reader, averaged when the words are known. */
export function rankVector(v: ArrayLike<number>, top = 3, text = ""): Ranked[] {
  const a = encoderProbs(v);
  const b = text && WORDS ? WORDS.probs(text) : null;
  return a
    .map((p, k) => ({ intent: CLASSES[k] as string, p: b ? (p + (b[k] as number)) / 2 : p }))
    .sort((x, y) => y.p - x.p)
    .slice(0, top);
}

/** The model over any encoder; the real one is `loadEncoder`, tests pass their own. */
export function intentModel(encode: Encode): IntentModel {
  const seen = new Map<string, Ranked[]>(); // one sentence is asked about several times in one turn
  return {
    bar: head.bar,
    floor: head.ambiguousFloor,
    embed: (text) => encode(text.trim().toLowerCase()),
    async rank(text) {
      const key = text.trim().toLowerCase();
      const hit = seen.get(key);
      if (hit) return hit;
      let out: Ranked[];
      try {
        out = rankVector(await encode(key), 3, key);
      } catch {
        out = [{ intent: "none", p: 0 }];
      }
      if (seen.size > 200) seen.clear();
      seen.set(key, out);
      return out;
    },
  };
}

/** multilingual-e5-small from `<dir>/Xenova/multilingual-e5-small`; null when the files are not there. */
export function loadEncoder(modelsDir: string): Encode | null {
  if (!modelsDir || !existsSync(join(modelsDir, "Xenova", "multilingual-e5-small", "onnx", "model_quantized.onnx"))) return null;
  let extractor: Promise<(t: string, o: object) => Promise<{ data: ArrayLike<number> }>> | null = null;
  return async (text) => {
    extractor ??= import("@huggingface/transformers").then(async ({ pipeline, env }) => {
      env.allowRemoteModels = false; // nothing is fetched
      env.localModelPath = modelsDir;
      return (await pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" })) as never;
    });
    const out = await (await extractor)(`query: ${text}`, { pooling: "mean", normalize: true });
    return Array.from(out.data);
  };
}

/** The model for this install, or null when its files are not present (the built-in rules then answer alone). */
export function loadIntentModel(modelsDir: string): IntentModel | null {
  const encode = loadEncoder(modelsDir);
  return encode ? intentModel(encode) : null;
}

export type Decision =
  | { kind: "act"; intent: string }
  | { kind: "ask"; options: [string, string] }
  | { kind: "unknown" };

/** Trust, ask, or say nothing: the one place the confidence bar is applied. */
export function decide(model: IntentModel, ranked: Ranked[]): Decision {
  const [a, b] = ranked;
  if (!a || a.intent === "none") return { kind: "unknown" };
  if (a.p >= model.bar) return { kind: "act", intent: a.intent };
  if (b && b.intent !== "none" && b.p >= model.floor && a.p >= model.floor) return { kind: "ask", options: [a.intent, b.intent] };
  return { kind: "unknown" };
}

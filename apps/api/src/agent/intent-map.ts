/**
 * What to DO for each intent the decision model recognises (prompt A3). Every one of the 85 intents has a plan:
 *
 *   go     open a screen                           (no data is touched)
 *   ui     change how the app looks or behaves     (theme, language, voice, simple mode) through a strict whitelist
 *   read   show the answer: a screen that holds it (the built-in answers in local-intent.ts format a few directly)
 *   write  something that would change data: the person is taken to the screen where it is done, or a confirm card is
 *          prepared by a runner; NOTHING changes without Accept
 *   help   a plain answer
 *
 * The UI commands are the only thing a reply can ask the screen to do, and each is validated here and again in the browser.
 */
import { z } from "zod";

export const SCREENS = [
  "/", "/transactions", "/import", "/accounts", "/bills", "/plan", "/investments", "/reports", "/categories", "/insights",
  "/settings", "/board", "/alerts", "/people", "/properties", "/holdings", "/policies", "/documents", "/business", "/rules",
  "/organise", "/assistant",
] as const;

export const LANGUAGE_CODES = ["en", "hi", "mr", "bn", "te", "ta", "gu", "kn", "ml", "or", "pa", "as", "ur", "kok", "ne"] as const;

export const UiCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("navigate"), to: z.enum(SCREENS) }),
  z.object({ type: z.literal("theme"), value: z.enum(["light", "dark"]) }),
  z.object({ type: z.literal("language"), code: z.enum(LANGUAGE_CODES) }),
  z.object({ type: z.literal("voice"), enabled: z.boolean() }),
  z.object({ type: z.literal("simpleMode"), enabled: z.boolean() }),
  z.object({ type: z.literal("help"), section: z.enum(["guides", "write"]).optional() }),
  // "did you mean A or B?": the person taps one, and the sentence goes back with that meaning
  z.object({ type: z.literal("choices"), options: z.array(z.object({ intent: z.string().min(2).max(60), label: z.string().min(2).max(90) })).min(2).max(3) }),
]);
export type UiCommand = z.infer<typeof UiCommand>;

export interface Plan {
  kind: "go" | "ui" | "read" | "write" | "help";
  command?: UiCommand;
  /** What Warren says. */
  reply: string;
}

const GO: Record<string, [(typeof SCREENS)[number], string]> = {
  go_dashboard: ["/", "the home screen"],
  go_transactions: ["/transactions", "your transactions"],
  go_import: ["/import", "the page for importing a statement"],
  go_accounts: ["/accounts", "your accounts"],
  go_bills: ["/bills", "your bills"],
  go_plan: ["/plan", "your plan"],
  go_investments: ["/investments", "your investments"],
  go_reports: ["/reports", "your reports"],
  go_categories: ["/categories", "your categories"],
  go_insights: ["/insights", "your insights"],
  go_settings: ["/settings", "settings"],
  go_board: ["/board", "the board"],
  go_alerts: ["/alerts", "your alerts"],
  go_family: ["/people", "your family page"],
  go_properties: ["/properties", "your properties"],
  go_holdings: ["/holdings", "your holdings"],
  go_policies: ["/policies", "your policies"],
  go_documents: ["/documents", "your documents"],
  go_business: ["/business", "your business books"],
  go_rules: ["/rules", "your rules"],
  go_organise: ["/organise", "tags and merchants"],
  go_assistant: ["/assistant", "the assistant"],
};

/** Questions whose answer is on a screen: the screen opens. (Some are also answered in words by local-intent.ts.) */
const READ_SCREEN: Record<string, [(typeof SCREENS)[number], string]> = {
  account_balance: ["/accounts", "the balance of your accounts"],
  investments_summary: ["/investments", "how your investments are doing"],
  investments_realized: ["/investments", "the profit you have booked"],
  insights: ["/insights", "your insights"],
  business_overview: ["/business", "your business overview"],
  invoice_list: ["/business", "your invoices"],
  find_transaction: ["/transactions", "your transactions, where you can search for the payment"],
  recurring_list: ["/bills", "your repeating payments"],
  loan_schedule: ["/accounts", "your loans"],
  fx_rates: ["/settings", "your exchange rates"],
  rule_history: ["/rules", "what your rules have changed"],
  board_view: ["/board", "your board summary"],
  spent_on: ["/reports", "your spending by category"],
};

/** Changes: the screen where the person finishes it, with the confirm step there. */
const WRITE_SCREEN: Record<string, [(typeof SCREENS)[number], string]> = {
  add_expense: ["/transactions", "adding an expense"],
  add_income: ["/transactions", "adding income"],
  delete_transaction: ["/transactions", "deleting a transaction"],
  recategorise: ["/transactions", "changing a category"],
  split_transaction: ["/transactions", "splitting a transaction"],
  transfer_money: ["/transactions", "recording a transfer"],
  settle_pending: ["/transactions", "settling pending payments"],
  transfer_pairing: ["/transactions", "matching your transfers"],
  create_account: ["/accounts", "adding an account"],
  set_account_value: ["/accounts", "updating a value"],
  set_budget: ["/plan", "setting a budget"],
  move_budget: ["/plan", "moving budget between categories"],
  copy_budget: ["/plan", "copying a budget"],
  create_goal: ["/plan", "creating a goal"],
  goal_pledge: ["/plan", "adding money to a goal"],
  sinking_fund: ["/plan", "a saving-up fund"],
  add_bill: ["/bills", "adding a bill"],
  mark_bill_paid: ["/bills", "marking a bill as paid"],
  skip_bill: ["/bills", "skipping a bill"],
  detect_recurring: ["/bills", "finding your repeating payments"],
  create_rule: ["/rules", "creating a rule"],
  run_rules: ["/rules", "running your rules"],
  create_category: ["/categories", "adding a category"],
  create_tag: ["/organise", "adding a tag"],
  create_merchant: ["/organise", "adding a merchant"],
  record_trade: ["/investments", "recording a trade"],
  set_price: ["/investments", "updating a price"],
  set_holding_rate: ["/holdings", "setting an interest rate"],
  set_fx_rate: ["/settings", "setting an exchange rate"],
  export_data: ["/settings", "exporting your data"],
  backup_data: ["/settings", "making a backup"],
};

const HELP_TEXT: Record<string, string> = {
  help_import:
    "To bring a statement in, open Import and drop the file (PDF, CSV or Excel; password-protected PDFs ask for the password). Every row is shown and the totals are checked against the statement's balances before anything is saved.",
  help_privacy:
    "Your records stay on this computer. Nothing is sent anywhere unless you set that up in Settings, bank-printed details are encrypted and shown masked, and what you say is turned into words here and never stored.",
};

const LANGUAGE_WORDS: Record<string, (typeof LANGUAGE_CODES)[number]> = {
  english: "en", hindi: "hi", हिन्दी: "hi", हिंदी: "hi", marathi: "mr", मराठी: "mr", bengali: "bn", bangla: "bn", বাংলা: "bn",
  telugu: "te", తెలుగు: "te", tamil: "ta", தமிழ்: "ta", gujarati: "gu", ગુજરાતી: "gu", kannada: "kn", ಕನ್ನಡ: "kn",
  malayalam: "ml", മലയാളം: "ml", odia: "or", oriya: "or", ଓଡ଼ିଆ: "or", punjabi: "pa", ਪੰਜਾਬੀ: "pa", assamese: "as", অসমীয়া: "as",
  urdu: "ur", اردو: "ur", konkani: "kok", कोंकणी: "kok", nepali: "ne", नेपाली: "ne",
};

/** The language a sentence names, if it names one of the languages the screens are shown in. */
export function languageIn(text: string): (typeof LANGUAGE_CODES)[number] | null {
  const t = text.toLowerCase();
  for (const [w, code] of Object.entries(LANGUAGE_WORDS)) if (t.includes(w.toLowerCase())) return code;
  return null;
}

/** Whether "simple mode" is being switched on or off by this sentence. */
export function simpleModeWanted(text: string): boolean {
  return !/\b(off|advanced|full|everything|all (?:the )?(?:options|features)|more options|show all)\b/i.test(text);
}

/** The plan for an intent the model is sure of, or null for an intent that needs no action here (none, or a question answered in words). */
export function planFor(intent: string, text: string): Plan | null {
  const go = GO[intent];
  if (go) return { kind: "go", command: { type: "navigate", to: go[0] }, reply: `Opening ${go[1]}.` };

  switch (intent) {
    case "dark_mode":
      return { kind: "ui", command: { type: "theme", value: "dark" }, reply: "Switched to the dark theme." };
    case "light_mode":
      return { kind: "ui", command: { type: "theme", value: "light" }, reply: "Switched to the light theme." };
    case "voice_off":
      return { kind: "ui", command: { type: "voice", enabled: false }, reply: "The voice button is off. You can turn it back on in Settings, or by asking." };
    case "voice_on":
      return { kind: "ui", command: { type: "voice", enabled: true }, reply: "The voice button is on." };
    case "simple_mode": {
      const on = simpleModeWanted(text);
      return { kind: "ui", command: { type: "simpleMode", enabled: on }, reply: on ? "Simple mode is on: fewer options." : "Simple mode is off: every feature is shown." };
    }
    case "language_change": {
      const code = languageIn(text);
      if (code) return { kind: "ui", command: { type: "language", code }, reply: "Language changed." };
      return { kind: "go", command: { type: "navigate", to: "/settings" }, reply: "Which language? You can also pick it in Settings, Appearance." };
    }
    case "go_help":
      return { kind: "go", command: { type: "help", section: "guides" }, reply: "Opening help." };
    case "send_suggestion":
      return { kind: "go", command: { type: "help", section: "write" }, reply: "Opening the form to write to us. Nothing is sent: it is kept on this computer." };
    case "help_import":
    case "help_privacy":
      return { kind: "help", reply: HELP_TEXT[intent] as string };
    default:
  }
  const read = READ_SCREEN[intent];
  if (read) return { kind: "read", command: { type: "navigate", to: read[0] }, reply: `Here is ${read[1]}.` };
  const write = WRITE_SCREEN[intent];
  if (write)
    return {
      kind: "write",
      command: { type: "navigate", to: write[0] },
      reply: `That is ${write[1]}. I have opened the page where you do it; nothing changes until you confirm there.`,
    };
  return null;
}

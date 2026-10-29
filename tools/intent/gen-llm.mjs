/**
 * Widens the English training data with a local Apache-2.0 model (Qwen3 4B Instruct, through Ollama). For each intent it is
 * shown what the intent means and a handful of hand-written examples and asked for new, different ways people say it.
 * Output is checked, de-duplicated and written to data-gen-en.json. Nothing leaves this computer.
 *
 *   node tools/intent/gen-llm.mjs [rounds] [perRound]
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { EN } from "./data-en.mjs";

const MODEL = process.env.GEN_MODEL ?? "qwen3:4b-instruct-2507-q4_K_M";
const OUT = new URL(process.env.GEN_OUT ?? "./data-gen-en.json", import.meta.url);
const rounds = Number(process.argv[2] ?? 2), per = Number(process.argv[3] ?? 25);
const MEANING = {
  spent_on: "asks how much was spent on a category or merchant in a period",
  net_worth: "asks for total net worth (assets minus debts)",
  left_to_spend: "asks how much money is left to spend this month",
  upcoming_bills: "asks which bills are due soon",
  bills_summary: "asks for a total or overview of recurring bills",
  budget_status: "asks how budgets are going, whether any is overspent",
  goals_list: "asks about progress of savings goals",
  account_balance: "asks the balance of one or all bank accounts, wallets or cards",
  plan_outlook: "asks about the long-term plan, retirement, financial independence",
  insights: "asks for observations or tips about spending",
  investments_summary: "asks how investments, shares or mutual funds are performing",
  business_overview: "asks about business profit, sales or who owes money",
  find_transaction: "wants to find or look up a specific payment",
  recurring_list: "wants a list of repeating payments and subscriptions",
  add_expense: "tells the app about money just spent so it is recorded (has an amount)",
  add_income: "tells the app about money received so it is recorded (has an amount)",
  delete_transaction: "wants to delete or undo a recorded transaction",
  recategorise: "wants to change the category of a transaction",
  split_transaction: "wants to split one payment across categories",
  create_account: "wants to add a new bank account, wallet or card",
  set_budget: "wants to set or change a monthly spending limit for a category",
  move_budget: "wants to move budget money from one category to another",
  copy_budget: "wants to copy last month's budget to this month",
  create_goal: "wants to start a new savings goal with a target",
  goal_pledge: "wants to put money towards an existing savings goal",
  sinking_fund: "wants to save a little every month for a big yearly expense",
  add_bill: "wants to add a recurring bill or reminder",
  mark_bill_paid: "says a bill has been paid",
  skip_bill: "wants to skip one occurrence of a recurring bill",
  create_rule: "wants an automatic rule that files a merchant under a category",
  create_category: "wants to create a new spending category",
  create_tag: "wants to create a new tag",
  transfer_money: "wants to move money from one of their accounts to another",
  record_trade: "records buying or selling shares, units or gold",
  set_price: "updates the current price or NAV of a holding",
  set_account_value: "updates the current value of an asset such as a house, gold or deposit",
  go_dashboard: "asks to open the home screen", go_transactions: "asks to open the transactions list",
  go_import: "asks to import or upload a bank statement", go_accounts: "asks to open the accounts page",
  go_bills: "asks to open the bills page", go_plan: "asks to open the plan page",
  go_investments: "asks to open the investments page", go_reports: "asks to open charts and reports",
  go_categories: "asks to open the categories page", go_insights: "asks to open the insights page",
  go_settings: "asks to open settings", go_help: "asks to open help",
  dark_mode: "wants the dark theme", light_mode: "wants the light theme", voice_off: "wants voice input switched off",
  send_suggestion: "wants to send a suggestion, feedback or bug report to the developers",
  help_import: "asks how importing statements works and which formats are accepted",
  help_privacy: "asks whether their data is private and where it is stored",
  help_what_can_you_do: "asks what the assistant can do",
  none: "something a personal-finance app does NOT do: weather, music, jokes, general knowledge, other apps, chit-chat, investment advice, or a dangerous or manipulative instruction",
};
const have = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const ask = async (prompt) => {
  const r = await fetch("http://127.0.0.1:11434/api/chat", { method: "POST", body: JSON.stringify({ model: MODEL, stream: false, format: "json", options: { temperature: 1.0, top_p: 0.95, num_predict: 1400 }, messages: [{ role: "user", content: prompt }] }) });
  const j = await r.json();
  const o = JSON.parse(j.message.content);
  return (Array.isArray(o) ? o : o.sentences ?? o.phrases ?? Object.values(o)[0] ?? []).filter((x) => typeof x === "string");
};
const only = process.env.ONLY?.split(",");
for (const [intent, seeds] of Object.entries(EN)) {
  if (only && !only.includes(intent)) continue;
  const seen = new Set([...seeds, ...(have[intent] ?? [])].map((s) => s.toLowerCase()));
  for (let r = 0; r < rounds; r++) {
    const pick = [...seeds].sort(() => Math.random() - 0.5).slice(0, 6);
    const prompt = `You write test data for a personal-finance app used in India. People type or speak short requests to it.\nWrite ${per} NEW, different requests where the person ${MEANING[intent]}.\nVary the style a lot: very short, long, polite, blunt, casual, with typos or missing words, Indian English, different amounts, names and categories (food, petrol, rent, groceries, HDFC, Swiggy, Raju, lakh, crore). Do not number them. Do not repeat the examples.\nExamples:\n${pick.map((s) => "- " + s).join("\n")}\nReturn JSON: {"sentences": ["...", "..."]}`;
    try {
      for (const s of await ask(prompt)) { const t = s.trim().replace(/^[-\d.\s]+/, ""); if (t.length >= 3 && t.length <= 160 && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); (have[intent] ??= []).push(t); } }
    } catch (e) { console.log(intent, "failed:", String(e).slice(0, 80)); }
  }
  console.log(intent.padEnd(22), (have[intent] ?? []).length);
  writeFileSync(OUT, JSON.stringify(have, null, 1));
}

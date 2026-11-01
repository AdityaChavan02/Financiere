/**
 * Carrying out a change the person asked for in words (prompt A3). A runner takes the sentence and the household's own lists
 * (categories, accounts, bills, the latest transaction), fills in the details, and either
 *   - returns the registry action to prepare, with a plain sentence about what it is, or
 *   - asks for the one thing that is missing ("Which category is the budget for?"), or
 *   - returns null: no runner, so the person is taken to the page instead.
 *
 * A runner never changes anything. The action it names goes through the registry as the agent, so it becomes a card the person
 * must accept; amounts and names come from the sentence or from the household's lists, never from a guess.
 */
import { addDays } from "@financer/core";
import { descriptionOf, extractAmount, extractDecimal, findInText, type Named, nameAfter, titleCase } from "./slots.js";

export interface Lookups {
  today: string;
  currency: string;
  categories(): Promise<(Named & { kind: string; parentId?: string | null })[]>;
  accounts(): Promise<(Named & { kind: string })[]>;
  bills(): Promise<Named[]>;
  /** Newest first. */
  recentTransactions(limit: number): Promise<{ id: string; payee: string; amountMinor: string; postedOn: string }[]>;
}

export interface PreparedCall {
  name: string;
  args: Record<string, unknown>;
}
export type Outcome = { call: PreparedCall; say: string } | { ask: string } | null;

const rupees = (minor: bigint) => `₹${(Number(minor < 0n ? -minor : minor) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const month = (iso: string) => iso.slice(0, 7);
const nextMonth = (iso: string) => month(addDays(`${iso.slice(0, 7)}-28`, 5));
const prevMonth = (iso: string) => month(addDays(`${iso.slice(0, 7)}-01`, -1));
const list = (xs: Named[], n = 6) => {
  const roots = xs.filter((x) => !(x as { parentId?: string | null }).parentId);
  return (roots.length >= n ? roots : xs).slice(0, n).map((x) => x.name).join(", ");
};

const CURRENCY_WORDS: Record<string, string> = {
  dollar: "USD", dollars: "USD", usd: "USD", euro: "EUR", euros: "EUR", eur: "EUR", pound: "GBP", pounds: "GBP", gbp: "GBP",
  dirham: "AED", dirhams: "AED", aed: "AED", yen: "JPY", jpy: "JPY", dinar: "KWD", riyal: "SAR", sar: "SAR", singapore: "SGD", sgd: "SGD",
};

/** Words that start a request rather than name its subject: left out when looking for the thing's name in the sentence. */
const REQUEST_WORDS = ["add", "set", "make", "create", "new", "please", "pls", "kindly", "budget", "limit", "cap", "monthly", "per", "month", "a", "an", "the", "my", "to", "for", "of", "at", "is", "be", "i", "want", "need", "would", "like"];

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The month a request is about: "next month", "for December", "in March 2027", or this month when none is said. */
export function monthSaid(text: string, today: string): string {
  const t = text.toLowerCase();
  if (/\bnext month\b/.test(t)) return nextMonth(today);
  if (/\b(?:last|previous) month\b/.test(t)) return prevMonth(today);
  const m = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b(?:\s+(?:of\s+)?(20\d{2}))?/.exec(t);
  if (m && /\b(?:in|for|of|during|to|on|into)\b/.test(t)) {
    const index = MONTH_NAMES.findIndex((n) => n.startsWith((m[1] as string).slice(0, 3)));
    const thisYear = Number(today.slice(0, 4));
    const now = Number(today.slice(5, 7)) - 1;
    // a month already gone this year means the one coming
    const year = m[2] ? Number(m[2]) : index < now ? thisYear + 1 : thisYear;
    return `${year}-${String(index + 1).padStart(2, "0")}`;
  }
  return month(today);
}

export async function runWrite(intent: string, text: string, lk: Lookups): Promise<Outcome> {
  switch (intent) {
    case "set_budget": {
      const amount = extractAmount(text, lk.currency);
      const cats = (await lk.categories()).filter((c) => c.kind === "expense");
      const cat = findInText(text, cats, REQUEST_WORDS);
      if (!cat) return { ask: `Which category is the budget for? For example: ${list(cats)}.` };
      if (!amount) return { ask: `How much a month for ${cat.name}?` };
      const when = monthSaid(text, lk.today);
      return {
        call: { name: "budget.set", args: { month: when, categoryId: cat.id, amountMinor: amount.minor.toString() } },
        say: `Set the ${cat.name} budget for ${when} to ${rupees(amount.minor)}.`,
      };
    }
    case "copy_budget": {
      const to = /\bnext month\b/i.test(text) ? nextMonth(lk.today) : month(lk.today);
      const from = to === month(lk.today) ? prevMonth(lk.today) : month(lk.today);
      return { call: { name: "budget.copy", args: { from, to } }, say: `Copy the ${from} budget into ${to}.` };
    }
    case "create_category": {
      const name = nameAfter(text, ["category", "categories"]);
      if (!name) return { ask: "What should the category be called?" };
      const income = /\b(income|salary|earning|earnings)\b/i.test(text);
      return { call: { name: "category.create", args: { name, kind: income ? "income" : "expense" } }, say: `Add the ${income ? "income" : "spending"} category ${name}.` };
    }
    case "create_tag": {
      const name = nameAfter(text, ["tag", "label"]);
      if (!name) return { ask: "What should the tag be called?" };
      return { call: { name: "tag.create", args: { name } }, say: `Add the tag ${name}.` };
    }
    case "create_merchant": {
      const name = nameAfter(text, ["merchant", "payee", "vendor", "store", "shop"]);
      if (!name) return { ask: "What is the merchant called?" };
      return { call: { name: "merchant.create", args: { name } }, say: `Add the merchant ${name}.` };
    }
    case "mark_bill_paid":
    case "skip_bill": {
      const bills = await lk.bills();
      const bill = findInText(text, bills, REQUEST_WORDS);
      if (!bill) return { ask: bills.length ? `Which bill? For example: ${list(bills)}.` : "You have no bills yet. Add one first." };
      const paid = intent === "mark_bill_paid";
      return { call: { name: paid ? "bill.mark_paid" : "bill.skip", args: { id: bill.id } }, say: paid ? `Mark ${bill.name} as paid.` : `Skip the next ${bill.name}.` };
    }
    case "add_expense":
    case "add_income": {
      const amount = extractAmount(text, lk.currency);
      if (!amount) return { ask: `How much was it?` };
      const accounts = (await lk.accounts()).filter((a) => ["bank", "cash", "credit_card"].includes(a.kind));
      if (!accounts.length) return { ask: "Add an account first, then I can record it." };
      const account = findInText(text, accounts) ?? accounts[0];
      if (!account) return null;
      const cats = await lk.categories();
      const income = intent === "add_income";
      const cat = findInText(text, cats.filter((c) => (income ? c.kind === "income" : c.kind === "expense")), ["add", "spent", "paid", "got", "received"]);
      const yesterday = /\byesterday\b/i.test(text);
      const payee = descriptionOf(text, amount.span);
      const signed = income ? amount.minor : -amount.minor;
      return {
        call: {
          name: "transaction.create",
          args: {
            accountId: account.id,
            postedOn: yesterday ? addDays(lk.today, -1) : lk.today,
            amountMinor: signed.toString(),
            payee,
            ...(cat ? { categoryId: cat.id } : {}),
          },
        },
        say: `${income ? "Add income of" : "Add an expense of"} ${rupees(amount.minor)}${payee ? ` (${payee})` : ""} to ${account.name}${cat ? `, category ${cat.name}` : ""}.`,
      };
    }
    case "delete_transaction":
    case "recategorise": {
      const recent = await lk.recentTransactions(20);
      const amount = extractAmount(text, lk.currency);
      const named = findInText(
        text,
        recent.map((t) => ({ id: t.id, name: t.payee })),
        REQUEST_WORDS,
      );
      const tx = (named && recent.find((t) => t.id === named.id)) || (amount && recent.find((t) => BigInt(t.amountMinor) === -amount.minor || BigInt(t.amountMinor) === amount.minor)) || recent[0];
      if (!tx) return { ask: "I could not find a transaction to do that to." };
      const what = `${tx.payee || "a payment"} of ${rupees(BigInt(tx.amountMinor))} on ${tx.postedOn.split("-").reverse().join("/")}`;
      if (intent === "delete_transaction") return { call: { name: "transaction.delete", args: { id: tx.id } }, say: `Delete ${what}.` };
      const cats = await lk.categories();
      // "that was fuel, not shopping": the category wanted is the one before the "not"
      const wanted = text.split(/\b(?:not|instead of|rather than)\b/i)[0] ?? text;
      const cat = findInText(wanted, cats, ["change", "move", "put", "that", "last", "payment", "transaction", "category", "to", "as", "under"]);
      if (!cat) return { ask: `Which category should ${what} be in? For example: ${list(cats)}.` };
      return { call: { name: "transaction.update", args: { id: tx.id, categoryId: cat.id } }, say: `Move ${what} to ${cat.name}.` };
    }
    case "create_rule": {
      const cats = await lk.categories();
      const cat = findInText(text, cats, REQUEST_WORDS);
      const said = text
        .trim()
        .replace(/[.?!]+$/, "")
        .replace(/^(?:please\s+)?(?:create|make|add|set up)\s+(?:a\s+)?rule\s*(?:that|so that|to|:)?\s*/i, "")
        .replace(/^(?:always\s+)?(?:puts?|files?|marks?|sends?|categori[sz]es?)\s+/i, "");
      const m = /(?:when(?:ever)?|if|always|from now on|every)?\s*(?:put |mark |file |label |categori[sz]e |treat |call )?(?:payments? (?:to|from) |anything from |transactions? (?:to|from) )?["']?(.+?)["']?\s+(?:is|as|under|in|to|equals?|should be|means)\s+(?:always\s+)?(?:a |an |the )?(.+)$/i.exec(said);
      const payee = m?.[1]?.replace(/^(a rule[:,]?\s*|rule[:,]?\s*|make a rule that\s*|make it automatic that\s*|a rule so that\s*)/i, "").replace(/\b(please|pls|kindly)\b/gi, "").trim();
      if (!payee || payee.length < 2) return { ask: "Which payee should the rule be for?" };
      if (!cat) return { ask: `Which category should ${titleCase(payee)} go in? For example: ${list(cats)}.` };
      return { call: { name: "rule.from_payee", args: { payee: titleCase(payee), categoryId: cat.id, applyToExisting: false } }, say: `From now on put ${titleCase(payee)} in ${cat.name}.` };
    }
    case "set_fx_rate": {
      const word = Object.keys(CURRENCY_WORDS).find((w) => new RegExp(`\\b${w}\\b`, "i").test(text));
      const rate = extractDecimal(text.replace(/\b1\b/, ""));
      if (!word) return { ask: "Which currency?" };
      if (!rate) return { ask: `What is the ${CURRENCY_WORDS[word]} rate?` };
      return { call: { name: "fx.set_rate", args: { from: CURRENCY_WORDS[word], to: lk.currency, date: lk.today, rate } }, say: `Set 1 ${CURRENCY_WORDS[word]} = ${rate} ${lk.currency} for today.` };
    }
    case "run_rules":
      return { call: { name: "rule.run_all", args: {} }, say: "Run every rule over your transactions." };
    case "detect_recurring":
      return { call: { name: "recurring.detect", args: {} }, say: "Look through your transactions for payments that repeat." };
    case "transfer_pairing":
      return { call: { name: "transfer.auto_match", args: {} }, say: "Match the two sides of your transfers." };
    default:
      return null;
  }
}

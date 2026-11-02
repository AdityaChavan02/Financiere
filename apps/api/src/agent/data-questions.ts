/**
 * Questions about the household's own records, answered from them (not from a fixed list): "how much did I spend on Swiggy last
 * week", "what was my biggest expense in October", "when did I last pay the electricity bill", "which category do I spend most on",
 * "compare this month with last month", "how much is in my HDFC account".
 *
 * A question is read into a small structured query (what to count, which direction the money went, which category, account or
 * payee, which dates). The query becomes read-only registry actions (`transaction.search`, `account.list`, `category.list`), and the
 * answer is worked out from what they return. Nothing here changes data, and an answer always says which dates and what it covered,
 * so a wrong reading is visible at once instead of being trusted.
 *
 * It reads English. A sentence it does not understand as a question about records returns null and the other readers get it.
 */
import { addDays, endOfMonth, exponentOf, startOfMonth } from "@financer/core";

export interface Named {
  id: string;
  name: string;
}

export interface Period {
  from: string;
  to: string;
  /** how it is said back: "this month", "October 2026" */
  label: string;
}

export type Metric = "entities" | "recurring" | "total" | "count" | "average" | "biggest" | "smallest" | "last" | "list" | "top" | "compare" | "balance" | "saved";

export interface DataQuery {
  metric: Metric;
  /** which way the money went: spending, income, or both */
  direction: "out" | "in" | "any";
  /** words naming a payee ("swiggy"), looked for in the payee and note; two for "swiggy and zomato" */
  terms: string[];
  category?: Named;
  /** every category it covers: the one named and any that are about as good a match (the household's own and the built-in) */
  categoryIds: string[];
  account?: Named;
  /** null: no dates were said (the answer then covers everything, or this month for a total) */
  period: Period | null;
  /** the period said back when none was said and a default was used */
  defaulted: boolean;
  groupBy?: "category" | "payee";
  /** the earliest, not the latest ("when did I first ...") */
  oldest?: boolean;
  /** asked as a yes or no ("did I pay the rent"): the answer starts with one */
  yesNo?: boolean;
  /** only the payments that have no category yet */
  uncategorised?: boolean;
  /** "how many accounts do I have": what is counted, and which kind of account */
  entity?: { what: "accounts" | "categories"; kind?: string };
  /** words that count as much as the category: a payment with them in its payee or note is covered too */
  alsoTerms?: string[];
  /** the names of every category covered, for saying it back */
  categoryNames?: string[];
  n: number;
  /** the same question for the period before, for a comparison */
  before?: Period;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_ALIASES: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
  ...Object.fromEntries(MONTHS.map((m, i) => [m, i])),
};
const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 };

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m0: number, d: number) => `${y}-${pad(m0 + 1)}-${pad(d)}`;
const lastDay = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const weekday = (isoDate: string) => (new Date(`${isoDate}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday is 0
export const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const monthName = (m0: number) => `${(MONTHS[m0] as string).replace(/^./, (c) => c.toUpperCase())}`;

/** The dates a question talks about, or null when it names none. Whole periods; the current one runs to today. */
export function parsePeriod(text: string, today: string): Period | null {
  const t = ` ${text.toLowerCase().replace(/[?.!,]/g, " ").replace(/\s+/g, " ")} `;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;

  if (/\btoday\b/.test(t)) return { from: today, to: today, label: "today" };
  if (/\byesterday\b/.test(t)) {
    const d = addDays(today, -1);
    return { from: d, to: d, label: "yesterday" };
  }
  // an exact day: "on 5 october", "on 5th october 2026", "on 05/10/2026"
  const slash = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(t);
  if (slash) {
    const d = iso(Number(slash[3]), Number(slash[2]) - 1, Number(slash[1]));
    return { from: d, to: d, label: dmy(d) };
  }
  const dayMonth = new RegExp(`\\b(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${Object.keys(MONTH_ALIASES).join("|")})(?:\\s+(\\d{4}))?\\b`).exec(t);
  if (dayMonth) {
    const mm = MONTH_ALIASES[dayMonth[2] as string] as number;
    const yy = dayMonth[3] ? Number(dayMonth[3]) : mm > m || (mm === m && Number(dayMonth[1]) > Number(today.slice(8, 10))) ? y - 1 : y;
    const d = iso(yy, mm, Math.min(Number(dayMonth[1]), lastDay(yy, mm)));
    return { from: d, to: d, label: dmy(d) };
  }
  // the last N days, weeks or months
  const lastN = /\b(?:last|past|previous)\s+(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty)\s+(day|week|month)s?\b/.exec(t);
  if (lastN) {
    const n = /^\d+$/.test(lastN[1] as string) ? Number(lastN[1]) : (NUMBER_WORDS[lastN[1] as string] ?? 1);
    const unit = lastN[2] as string;
    const days = unit === "day" ? n : unit === "week" ? n * 7 : 0;
    if (unit === "month") {
      const from = addMonths(today, -n);
      return { from, to: today, label: `the last ${n} month${n === 1 ? "" : "s"}` };
    }
    return { from: addDays(today, -(days - 1)), to: today, label: `the last ${n} ${unit}${n === 1 ? "" : "s"}` };
  }
  if (/\bthis week\b/.test(t)) return { from: addDays(today, -weekday(today)), to: today, label: "this week" };
  if (/\blast week\b/.test(t)) {
    const monday = addDays(today, -weekday(today) - 7);
    return { from: monday, to: addDays(monday, 6), label: "last week" };
  }
  if (/\b(?:this|current) month\b/.test(t)) return { from: startOfMonth(today as never), to: today, label: "this month" };
  if (/\b(?:last|previous) month\b/.test(t)) {
    const prev = addDays(startOfMonth(today as never), -1);
    return { from: startOfMonth(prev), to: endOfMonth(prev), label: "last month" };
  }
  if (/\b(?:this|current) quarter\b/.test(t)) {
    const q0 = Math.floor(m / 3) * 3;
    return { from: iso(y, q0, 1), to: today, label: "this quarter" };
  }
  if (/\b(?:last|previous) quarter\b/.test(t)) {
    const q0 = Math.floor(m / 3) * 3 - 3;
    const yy = q0 < 0 ? y - 1 : y;
    const qq = (q0 + 12) % 12;
    return { from: iso(yy, qq, 1), to: iso(yy, qq + 2, lastDay(yy, qq + 2)), label: "last quarter" };
  }
  // the financial year, April to March
  if (/\b(?:this|current) (?:financial year|fy|fiscal year)\b/.test(t)) {
    const start = m >= 3 ? y : y - 1;
    return { from: iso(start, 3, 1), to: today, label: `this financial year (April ${start} to now)` };
  }
  if (/\b(?:last|previous) (?:financial year|fy|fiscal year)\b/.test(t)) {
    const start = (m >= 3 ? y : y - 1) - 1;
    return { from: iso(start, 3, 1), to: iso(start + 1, 2, 31), label: `last financial year (April ${start} to March ${start + 1})` };
  }
  if (/\b(?:this|current) year\b/.test(t)) return { from: iso(y, 0, 1), to: today, label: "this year" };
  if (/\b(?:last|previous) year\b/.test(t)) return { from: iso(y - 1, 0, 1), to: iso(y - 1, 11, 31), label: "last year" };
  // a month by name: "in october", "for october 2025", "during march"; "since april"
  const named = new RegExp(`\\b(in|for|during|since|of|from)\\s+(${Object.keys(MONTH_ALIASES).join("|")})(?:\\s+(\\d{4}))?\\b`).exec(t);
  if (named) {
    const mm = MONTH_ALIASES[named[2] as string] as number;
    const yy = named[3] ? Number(named[3]) : mm > m ? y - 1 : y;
    if (named[1] === "since") return { from: iso(yy, mm, 1), to: today, label: `since ${monthName(mm)} ${yy}` };
    const to = yy === y && mm === m ? today : iso(yy, mm, lastDay(yy, mm));
    return { from: iso(yy, mm, 1), to, label: `${monthName(mm)} ${yy}` };
  }
  const yearOnly = /\b(?:in|for|during)\s+(20\d{2})\b/.exec(t);
  if (yearOnly) {
    const yy = Number(yearOnly[1]);
    return { from: iso(yy, 0, 1), to: yy === y ? today : iso(yy, 11, 31), label: String(yy) };
  }
  return null;
}

/** `iso` date moved by whole months, keeping the day (or the month's last day when it is shorter). */
function addMonths(isoDate: string, by: number): string {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7)) - 1 + by;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return iso(yy, mm, Math.min(Number(isoDate.slice(8, 10)), lastDay(yy, mm)));
}

/** The period of the same length just before this one ("this month" -> "last month"). */
export function periodBefore(p: Period, today: string): Period {
  if (p.label === "this month") {
    const prev = addDays(startOfMonth(today as never), -1);
    return { from: startOfMonth(prev), to: endOfMonth(prev), label: "last month" };
  }
  if (p.label === "last month") {
    const first = startOfMonth(p.from as never);
    const prev = addDays(first, -1);
    return { from: startOfMonth(prev), to: endOfMonth(prev), label: monthName(Number(prev.slice(5, 7)) - 1) };
  }
  if (p.label === "this year") return { from: iso(Number(p.from.slice(0, 4)) - 1, 0, 1), to: addMonths(today, -12), label: "the same time last year" };
  if (p.label === "last year") return { from: iso(Number(p.from.slice(0, 4)) - 1, 0, 1), to: iso(Number(p.from.slice(0, 4)) - 1, 11, 31), label: String(Number(p.from.slice(0, 4)) - 1) };
  const days = Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000) + 1;
  const to = addDays(p.from, -1);
  return { from: addDays(to, -(days - 1)), to, label: `the ${days} days before` };
}

// ---- words

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/&/g, " and ").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();

type Cat = Named & { kind?: string; parentId?: string | null };

/** Everyday words for what a category is called in this household. Brands are left out on purpose: a payee is not a category. */
const SYNONYMS: [RegExp, string[]][] = [
  [/groc|supermarket|kirana|vegetable/, ["grocery", "groceries", "vegetables", "veggies", "kirana", "supermarket"]],
  [/^food|dining|restaurant/, ["food", "dining", "restaurant", "restaurants", "eating out", "eat out", "takeaway", "meals"]],
  [/fuel|petrol/, ["fuel", "petrol", "diesel"]],
  [/transport|travel|taxi|cab/, ["transport", "travel", "cab", "cabs", "taxi", "commute"]],
  [/^rent/, ["rent", "housing"]],
  [/electric|utilit|power/, ["electricity", "utilities", "utility", "power bill"]],
  [/medic|^health|pharm|doctor/, ["medical", "medicine", "medicines", "health", "doctor", "pharmacy"]],
  [/^shop|cloth|apparel/, ["shopping", "clothes", "clothing"]],
  [/entertain|movie|stream/, ["entertainment", "movies", "streaming"]],
  [/educat|school|tuition/, ["education", "school", "tuition", "fees"]],
  [/insur/, ["insurance", "premium", "premiums"]],
];

/** Words that name a kind of money or a rhythm, not a place it went: never enough to pick a category. */
const GENERIC_CATEGORY_WORDS = new Set([
  "expense", "expenses", "income", "other", "others", "misc", "general", "spending", "payments", "payment", "bills", "bill", "transfer", "transfers",
  "business", "personal", "savings", "saving", "monthly", "weekly", "yearly", "annual", "daily", "support", "needs", "received", "paid", "total",
]);

/**
 * The household categories a sentence names. Of the categories that fit about equally, those highest in the tree win ("food" is
 * Food & dining, not Pet food two levels down; "food" may also be a custom "Dining out" the household made), a category includes
 * everything inside it when it is read, and "shopping and food" names two.
 */
function matchCategories(t: string, cats: Cat[]): { list: Named[]; loose: string[] } {
  const byId = new Map(cats.map((c) => [c.id, c]));
  const depth = (c: Cat) => {
    let d = 0;
    for (let p = c.parentId ? byId.get(c.parentId) : undefined; p && d < 8; p = p.parentId ? byId.get(p.parentId) : undefined) d++;
    return d;
  };
  const loose: string[] = [];
  const group = (text: string): Named[] => {
    const hay = ` ${norm(text)} `;
    const scored: { c: Cat; score: number; depth: number; via: string[] }[] = [];
    for (const c of cats) {
      const n = norm(c.name);
      if (!n) continue;
      let score = 0;
      let via: string[] = [];
      if (hay.includes(` ${n} `) && !GENERIC_CATEGORY_WORDS.has(n)) {
        score = 100 + n.length;
        // a one-word name ("groceries") is also a word a payee may carry, in a payment nobody put in the category
        if (!n.includes(" ")) via = [n];
      } else {
        const words = n.split(" ").filter((w) => w.length > 3 && !GENERIC_CATEGORY_WORDS.has(w));
        const hit = words.filter((w) => hay.includes(` ${w} `) || hay.includes(` ${w}s `));
        if (hit.length) {
          score = 70;
          via = hit;
        } else {
          const syn = SYNONYMS.find(([re]) => re.test(n));
          const said = syn?.[1].filter((w) => hay.includes(` ${w} `)) ?? [];
          if (said.length) {
            score = 60;
            via = said;
          }
        }
      }
      if (score) scored.push({ c, score, depth: depth(c), via });
    }
    if (scored.length === 0) return [];
    const top = Math.max(...scored.map((x) => x.score));
    // about as good as the best, and no deeper in the tree than the shallowest of those
    const near = scored.filter((x) => x.score >= top - 15);
    const shallow = Math.min(...near.map((x) => x.depth));
    // the words a loose match came from also count as words in a payee's name ("coffee" the category, or "Coffee House" the payee)
    for (const x of near) for (const w of x.via) if (w.length >= 4 && !loose.includes(w)) loose.push(w);
    return near
      .filter((x) => x.depth === shallow)
      .sort((a, b) => b.score - a.score || a.c.name.length - b.c.name.length)
      .slice(0, 4)
      .map((x) => ({ id: x.c.id, name: x.c.name }));
  };
  const out: Named[] = [];
  for (const chunk of t.split(/\b(?:and|or)\b/)) for (const c of group(chunk)) if (!out.some((x) => x.id === c.id)) out.push(c);
  return { list: out.slice(0, 5), loose: loose.slice(0, 4) };
}

function matchAccount(t: string, accts: (Named & { kind?: string })[]): Named | null {
  const hay = ` ${norm(t)} `;
  const found = accts.filter((a) => {
    const n = norm(a.name);
    if (!n) return false;
    if (hay.includes(` ${n} `)) return true;
    // a distinctive word of the name ("hdfc" of "HDFC Savings"), but not the generic ones
    return n.split(" ").some((w) => w.length > 2 && !["bank", "account", "savings", "saving", "current", "card", "credit", "wallet"].includes(w) && hay.includes(` ${w} `));
  });
  if (found.length === 1) return found[0] as Named;
  // "cash", "credit card"
  const kindWord = /\bcash\b/.test(hay) ? "cash" : /\bcredit card\b/.test(hay) ? "credit_card" : null;
  const byKind = kindWord ? accts.filter((a) => a.kind === kindWord) : [];
  return byKind.length === 1 ? (byKind[0] as Named) : null;
}

const STOP = new Set(
  (
    "how much many did do does i my me we our the a an and or of on at in to from for with by is are was were be been have has had it its this that these those " +
    "what which who whom when where why tell show give list find get got please pls spend spent spending paid pay paying earn earned earning received receive " +
    "income expense expenses cost costs total all any some money amount amounts rupees rupee rs inr transactions transaction payments payment times time " +
    "last first latest recent most biggest largest highest lowest smallest least top bottom average avg compare compared versus vs than more less " +
    "month months week weeks year years day days today yesterday ago past previous current since during between into out account bank category categories " +
    "bought buy order ordered ordering purchase purchases charge charged debit debited credit credited balance saved save saving savings count number there " +
    "bill bills monthly weekly yearly daily break down breakdown so far make made use used using thing things merchant merchants shop shops payee payees person people am per each every owe still yet ever " +
    "much often frequently usually typically normally generally mostly just only also then if can could would should will shall may might need needs own"
  ).split(" "),
);

/** The words naming a payee: what is left of the question once the question words, the dates and the matched names are taken out. */
function payeeTerms(t: string, taken: string[]): string[] {
  const dropped = taken.flatMap((x) => norm(x).split(" "));
  const stripped = norm(t)
    .replace(/\b(?:in|for|during|since|of|from)\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:\s+\d{4})?\b/g, " ")
    .replace(/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:\s+\d{4})?\b/g, " ")
    .replace(/\b(?:last|past|previous)\s+\w+\s+(?:day|week|month)s?\b/g, " ")
    .replace(/\b(?:this|last|previous|current)\s+(?:week|month|quarter|year|financial year|fy)\b/g, " ");
  // "swiggy and zomato" is two payees; the household's category words are already out
  const out: string[] = [];
  for (const chunk of stripped.split(/\b(?:and|or|vs|versus|plus)\b/)) {
    const words = chunk
      .split(" ")
      .filter((w) => w && !STOP.has(w) && !dropped.includes(w) && !/^\d+$/.test(w));
    const term = words.slice(0, 3).join(" ");
    if (term && !out.includes(term)) out.push(term);
  }
  return out.slice(0, 4);
}

const ENTITY = /\b(?:how many|number of|count(?: of)?)\s+(?:of\s+)?(?:my\s+|the\s+|our\s+)?(?:(bank|savings|credit card|cash|current|active|different|separate)\s+)?(accounts?|categories)\b/;
const UNCATEGORISED = /\b(?:un-?categori[sz]ed|not (?:yet )?categori[sz]ed|(?:without|with no|missing|lacking|lacks?|no|needs?) (?:a |any )?categor(?:y|ies))\b/;
const FUTURE_OR_CAPACITY = /\b(owe|debts?|liabilit|loans?|can i spend|safe to spend|left to spend|available to spend|can i afford|should i|will i|going to|upcoming|due|overdue|next month|budget|goal|plan|retire|independen|net worth|networth|assets|invest(?:ment)?s?)\b/;
const QUESTION_START = /^(?:how|what|which|who|whom|when|where|why|did|do|does|have|has|was|were|is|are|am|can|show|list|tell|give|find|count|total|compare|whats|what's|biggest|largest|highest|lowest|smallest|top|break)\b/;
const ANALYTIC = /\b(spen[dt]|spending|paid|pay|earn(?:ed)?|received|income|salary|expense|expenses|cost|bought|buy|purchase|purchases|transactions?|payments?|biggest|largest|highest|lowest|smallest|average|total|how many|how much|top|most|compare|balance|saved|save|savings|orders?|ordered|bills?|subscriptions?|recurring|repeating|emis?)\b/;
// something to be done, not asked
const IMPERATIVE = /^(?:add|record|log|note|create|set|make|delete|remove|move|change|update|transfer|send|pay|open|go|switch|turn|import|export|backup|mark|skip|copy|split|rename)\b/;

/** A cheap check first: most sentences are not questions about records, and then nothing else is looked up. */
export const looksLikeDataQuestion = (text: string): boolean => ANALYTIC.test(text.toLowerCase());

export function parseDataQuery(raw: string, today: string, cats: Cat[], accts: (Named & { kind?: string })[]): DataQuery | null {
  const t0 = raw.toLowerCase().replace(/\s+/g, " ").trim();
  const t = t0.replace(/[?.!]+$/g, "").replace(/^(?:hey |hi |ok |okay |so |and |please |pls |warren,? )+/, "");
  if (!t || IMPERATIVE.test(t) || FUTURE_OR_CAPACITY.test(t)) return null;
  // a question, or a request to see figures; "I spent 450 on coffee" is a statement, not one
  const statement = /^(?:i|we)\b/.test(t) && !t0.endsWith("?") && !/^(?:i|we)\s+(?:spent|paid|earned|received)\b.*\b(?:how|what|which)\b/.test(t);
  const asked = t0.endsWith("?") || QUESTION_START.test(t) || (!statement && !/\b\d{3,}\b/.test(t));
  if (!asked || !ANALYTIC.test(t)) return null;

  // "how many accounts do I have": a count of the household's own things, not of payments
  const counted = ENTITY.exec(t);
  if (counted && !/\b(?:spent|spend|paid|pay|transactions?|payments?|bought|earned)\b/.test(t)) {
    const what = /^account/.test(counted[2] as string) ? "accounts" : "categories";
    const kindWord = (counted[1] ?? "").trim();
    const kind = kindWord === "bank" || kindWord === "current" || kindWord === "savings" ? "bank" : kindWord === "credit card" ? "credit_card" : kindWord === "cash" ? "cash" : undefined;
    return { metric: "entities", direction: "any", terms: [], categoryIds: [], period: null, defaulted: false, entity: { what, ...(kind ? { kind } : {}) }, n: 1 };
  }
  const uncategorised = UNCATEGORISED.test(t);

  let period = parsePeriod(t, today);
  const { list: matched, loose } = matchCategories(t, cats);
  const category = matched[0];
  const account = matchAccount(t, accts);

  const wantsIn = /\b(earn(?:ed|ing)?|received|receive|income|salary|credited|deposit(?:ed)?|got paid|came in|coming in|refunds?|get my salary|got my salary)\b/.test(t);
  const wantsOut = /\b(spen[dt]|spending|paid|pay|expenses?|cost|bought|buy|purchases?|charged|debited|ordered|bills?)\b/.test(t);
  let direction: DataQuery["direction"] = wantsIn && !wantsOut ? "in" : wantsOut && !wantsIn ? "out" : wantsIn && wantsOut ? "any" : "out";
  if (/\b(transactions?|payments?)\b/.test(t) && !wantsIn && !wantsOut) direction = "any";

  const n = (() => {
    const m = /\b(?:top|last|latest|recent|biggest|largest|highest|first|bottom|smallest|lowest)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/.exec(t) ?? /\b(\d+|three|four|five|six|seven|eight|nine|ten)\s+(?:biggest|largest|highest|smallest|lowest|latest|recent|top)\b/.exec(t);
    if (!m) return 0;
    return /^\d+$/.test(m[1] as string) ? Math.min(Number(m[1]), 25) : (NUMBER_WORDS[m[1] as string] ?? 0);
  })();

  const yesNo = /^(?:did|do|does|have|has|was|were|is|are)\b/.test(t) && !/\b(more|less|higher|lower|bigger|smaller|much|many)\b/.test(t);
  const habitual = /\b(do i|am i|usually|typically|normally|generally|on average|average|avg|per month|a month|monthly|each month|every month)\b/.test(t);

  let metric: Metric = "total";
  const wantsRecurring = /\b(subscriptions?|recurring|repeating|emis?|standing instructions?|auto ?pay)\b/.test(t);
  let groupBy: DataQuery["groupBy"];
  let before: Period | undefined;
  const lastWords = /\bwhen\b.*\b(last|first)\b|\blast (?:time|payment|transaction|thing|expense)\b|\bmost recent\b|\bwhen (?:did|was) (?:i|my)\b.*\b(?:pay|paid|get|got|receive|received|buy|bought|order|ordered|spend|spent)\b/;
  if (wantsRecurring && !/\b(spent|paid|earned)\b/.test(t)) metric = "recurring";
  else if (/\b(balance|how much (?:money |cash )?(?:do i have|is (?:there )?in|have i got)|how much is in|money in my)\b/.test(t) && !/\b(spent|spend|paid|earned)\b/.test(t)) metric = "balance";
  else if (/\b(compare|compared|versus|vs)\b/.test(t) || /\b(more|less|higher|lower|bigger|smaller)\b.*\bthan\b/.test(t) || /\bthan (?:last|previous|this)\b/.test(t) || /\bdifference\b/.test(t)) metric = "compare";
  else if (/\b(which|what)\s+(?:category|categories)\b.*\b(most|highest|top|biggest|largest)\b|\bmost\b.*\bcategor/.test(t) || /\b(?:spend|spent|spending)\s+(?:the )?most\s+(?:on|in)\b/.test(t) || /\bbreak ?down\b.*\bcategor|\bby category\b|\bper category\b/.test(t)) {
    metric = "top";
    groupBy = "category";
  } else if (/\b(who|which (?:payee|merchant|shop|person|store)|where)\b.*\b(most|top|highest|biggest|often|frequently)\b|\btop\b.*\b(payees?|merchants?|shops?)\b|\bmost (?:often|frequent)\b/.test(t)) {
    metric = "top";
    groupBy = "payee";
  } else if (lastWords.test(t) && !n) metric = "last";
  else if (/\b(biggest|largest|highest|maximum|max|most expensive|top)\b/.test(t)) metric = "biggest";
  else if (/\b(smallest|lowest|minimum|min|cheapest|least)\b/.test(t)) metric = "smallest";
  else if (/\b(how many|number of|count)\b/.test(t)) metric = "count";
  else if (/\b(average|avg|on average)\b/.test(t) || (habitual && !period && /\b(spend|spending|earn)\b/.test(t))) metric = "average";
  else if ((/\b(show|list|latest|recent|what were my (?:last|recent))\b/.test(t) && /\b(transactions?|payments?|expenses?|purchases?|entries)\b/.test(t)) || /\bwhat did i (?:buy|pay for|spend on)\b/.test(t) || /\blast \d+\b/.test(t) && /\b(transactions?|payments?|expenses?)\b/.test(t)) metric = "list";
  else if (/\b(how much (?:did|have) i save|saved|savings|how much (?:was|is) left)\b/.test(t)) metric = "saved";

  // "what is my salary": the latest credit
  if (/^(?:what(?:'s| is)|show)\s+my\s+(?:salary|income)\b/.test(t)) {
    metric = "last";
    direction = "in";
  }
  // the biggest or smallest is of spending unless money in was asked for
  if ((metric === "biggest" || metric === "smallest") && !wantsIn) direction = "out";

  let usePeriod = period;
  let defaulted = false;
  if (metric === "compare") {
    // "this month compared with last month", "did I spend more this month than last month", "...on food than last month"
    const parts = t.split(/\b(?:than|compared (?:to|with)|compared|versus|vs|with|against)\b|\bto (?=last|previous|this)/);
    const left = parsePeriod(parts[0] ?? "", today);
    const right = parts[1] ? parsePeriod(parts[1], today) : null;
    usePeriod = left ?? { from: startOfMonth(today as never), to: today, label: "this month" };
    before = right && right.label !== usePeriod.label ? right : periodBefore(usePeriod, today);
    period = usePeriod;
  } else if (uncategorised) {
    // the payments still waiting for a category, wherever they are in time unless dates were said
    usePeriod = period;
    if (!/\b(?:expenses?|spend|spending|paid|bought)\b/.test(t) && !wantsIn) direction = "any";
  } else if (!usePeriod && (metric === "average" || (habitual && (metric === "total" || metric === "count")))) {
    // "what do I spend on rent": a habit, so a few months, not the part of this one so far
    usePeriod = { from: addMonths(today, -3), to: today, label: "the last 3 months" };
    if (metric !== "count") metric = "average";
  } else if (!usePeriod && (metric === "total" || metric === "count" || metric === "saved" || metric === "top")) {
    usePeriod = { from: startOfMonth(today as never), to: today, label: "this month" };
    defaulted = true;
  } else if (!usePeriod && (metric === "biggest" || metric === "smallest" || metric === "list") && !n) {
    // no dates said: everything on record
    usePeriod = null;
  }

  const taken = [...matched.map((c) => c.name), account?.name ?? "", ...matched.flatMap((c) => SYNONYMS.filter(([re]) => re.test(norm(c.name))).flatMap(([, w]) => w))];
  let terms = payeeTerms(t, taken);
  // a spoken word that is only a category word is the category, not a payee
  if (matched.length) terms = terms.filter((x) => !matched.some((c) => SYNONYMS.some(([re, w]) => re.test(norm(c.name)) && w.includes(x))));
  if (/^(?:what(?:'s| is)|show)\s+my\s+(?:salary|income)\b/.test(t)) terms = category ? [] : ["salary"];
  // "uncategorised" is a state, not a payee
  if (uncategorised)
    terms = terms
      .map((x) => x.split(" ").filter((w) => !/categor|^(?:without|missing|lacking|lacks|no|need|needs|yet|any)$/.test(w)).join(" "))
      .filter(Boolean);
  return {
    metric,
    direction: metric === "saved" ? "any" : direction,
    terms,
    ...(category ? { category } : {}),
    categoryIds: matched.map((c) => c.id),
    ...(uncategorised ? { uncategorised: true } : {}),
    ...(loose.length && !uncategorised ? { alsoTerms: loose } : {}),
    ...(matched.length > 1 ? { categoryNames: matched.map((c) => c.name) } : {}),
    ...(account ? { account } : {}),
    period: usePeriod,
    defaulted,
    ...(yesNo && (metric === "total" || metric === "count") ? { yesNo: true } : {}),
    ...(groupBy ? { groupBy } : {}),
    ...(metric === "last" && /\b(?:first time|did i first|first payment|first transaction|earliest|oldest)\b/.test(t) ? { oldest: true } : {}),
    n: n || (metric === "biggest" || metric === "smallest" ? 1 : metric === "list" ? 10 : metric === "top" ? 5 : 1),
    ...(before ? { before } : {}),
  };
}

/** The registry reads the query needs: one summary over everything that matches (two for a comparison). */
export function readsFor(q: DataQuery): { name: string; args: Record<string, unknown> }[] {
  if (q.metric === "entities") return [{ name: q.entity?.what === "categories" ? "category.list" : "account.list", args: {} }];
  if (q.metric === "balance") return [{ name: "account.list", args: {} }];
  if (q.metric === "recurring") return [{ name: "recurring.list", args: { status: "active" } }];
  const summary = (p: Period | null) => ({
    name: "transaction.summary",
    args: {
      ...(q.terms.length ? { q: q.terms.join("|") } : {}),
      ...(q.categoryIds.length ? { categoryId: q.categoryIds.join(",") } : {}),
      ...(q.alsoTerms?.length && q.categoryIds.length ? { alsoQ: q.alsoTerms.join("|") } : {}),
      ...(q.uncategorised ? { uncategorised: "1" } : {}),
      ...(q.account ? { accountId: q.account.id } : {}),
      ...(p ? { from: p.from, to: p.to } : {}),
      // a comparison or a ranking of spending counts money out only (money in is never a category of spending)
      direction: (q.metric === "compare" || q.metric === "top") && q.direction === "any" ? "out" : q.direction,
      group: q.metric === "top" ? (q.groupBy ?? "category") : "none",
      top: Math.min(Math.max(q.n, 1), 50),
    },
  });
  const calls = [summary(q.period)];
  if (q.metric === "compare" && q.before) calls.push(summary(q.before));
  return calls;
}

/**
 * A question with no dates answered "this month" and found nothing, or a yes/no question with a "no": look at everything on record
 * too, so the answer says when it last happened instead of leaving the person to guess. Null when there is nothing more to read.
 */
export function widenReads(q: DataQuery, seen: Json[]): { name: string; args: Record<string, unknown> }[] | null {
  if (!q.period || !["total", "count", "average", "saved", "top"].includes(q.metric)) return null;
  const sums = seen.filter((r) => "outMinor" in r && "inMinor" in r) as unknown as Summary[];
  const s = sums[0];
  if (sums.length !== 1 || !s) return null;
  const rowsN = q.direction === "in" ? s.inCount : q.direction === "out" ? s.outCount : s.count;
  if (rowsN > 0) return null;
  return readsFor({ ...q, period: null, metric: "last", n: 1, groupBy: undefined });
}

// ---- answers

interface SummaryRow {
  postedOn: string;
  payee: string;
  payeeClean: string;
  amountMinor: string;
}
interface Summary {
  count: number;
  outCount: number;
  inCount: number;
  outMinor: string;
  inMinor: string;
  firstOn: string | null;
  lastOn: string | null;
  biggest: SummaryRow[];
  smallest: SummaryRow[];
  latest: SummaryRow[];
  earliest: SummaryRow | null;
  groups: { key: string; name: string; totalMinor: string; count: number }[];
}
type Json = Record<string, unknown>;

const rupees = (minor: bigint, currency: string) =>
  new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(minor) / 10 ** exponentOf(currency));
const abs = (n: bigint) => (n < 0n ? -n : n);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function covering(q: DataQuery): string {
  const bits: string[] = [];
  if (q.category) {
    const names = q.categoryNames?.join(" or ") ?? q.category.name;
    // the words that are only the category's own name are not worth saying again
    const extra = (q.alsoTerms ?? []).filter((x) => !names.toLowerCase().includes(x));
    bits.push(`${extra.length ? "in" : "under"} ${names}${extra.length ? ` (or named ${extra.map((x) => `"${x}"`).join(" or ")})` : ""}`);
  }
  if (q.uncategorised) bits.push("with no category");
  if (q.terms.length) bits.push(`matching ${q.terms.map((x) => `"${x}"`).join(" or ")}`);
  if (q.account) bits.push(`in ${q.account.name}`);
  return bits.join(" ");
}

/** "This month you spent", "In October 2026 you spent": the period said the way a person says it. */
const said = (p: Period | null, verb: string): string => {
  if (!p) return `Altogether you ${verb}`;
  return /^(this|last|the|today|yesterday)/.test(p.label) ? `${p.label.replace(/^./, (c) => c.toUpperCase())} you ${verb}` : `In ${p.label} you ${verb}`;
};

/** The answer to a query, from what the reads returned (in the order they were asked), in plain sentences. */
export function composeData(q: DataQuery, seen: Json[], currency: string, today: string): string {
  if (q.metric === "entities") {
    if (q.entity?.what === "categories") {
      const c = seen.find((r) => "categories" in r) as { categories: { parentId?: string | null }[] } | undefined;
      if (!c) return "I could not read your categories just now.";
      const top = c.categories.filter((x) => !x.parentId).length;
      return `You have ${plural(c.categories.length, "category", "categories")}, ${top} of them at the top level.`;
    }
    const a = seen.find((r) => "accounts" in r) as { accounts: { name: string; kind?: string; archived?: boolean }[] } | undefined;
    if (!a) return "I could not read your accounts just now.";
    const live = a.accounts.filter((x) => !x.archived);
    const pick = q.entity?.kind ? live.filter((x) => x.kind === q.entity?.kind) : live;
    const label = q.entity?.kind === "bank" ? "bank account" : q.entity?.kind === "credit_card" ? "credit card" : q.entity?.kind === "cash" ? "cash account" : "account";
    if (pick.length === 0) return `You have no ${label}s yet.`;
    return pick.length <= 6 ? `You have ${plural(pick.length, label)}: ${pick.map((x) => x.name).join(", ")}.` : `You have ${plural(pick.length, label)}.`;
  }
  if (q.metric === "balance") {
    const a = seen.find((r) => "accounts" in r) as { accounts: { name: string; balanceMinor?: string; currency?: string; archived?: boolean }[] } | undefined;
    if (!a) return "I could not read your accounts just now.";
    const live = a.accounts.filter((x) => !x.archived && x.balanceMinor !== undefined);
    // the total is of the accounts that count in net worth and reports (a named account is always answered)
    const counted = live.filter((x) => !(x as { excludeFromReports?: boolean }).excludeFromReports);
    const pick = q.account ? live.filter((x) => x.name === q.account?.name) : counted;
    if (pick.length === 0) return "I found no account like that.";
    if (pick.length === 1) {
      const x = pick[0] as { name: string; balanceMinor: string; currency?: string };
      return `${x.name} has ${rupees(BigInt(x.balanceMinor), x.currency ?? currency)}.`;
    }
    const sameCurrency = pick.every((x) => (x.currency ?? currency) === currency);
    const total = pick.reduce((sum, x) => sum + BigInt(x.balanceMinor as string), 0n);
    // a total below zero is money owed (cards, loans), never money the household has
    const lead =
      !sameCurrency ? "Your accounts:" : total < 0n ? `Across ${plural(pick.length, "account")} you owe ${rupees(-total, currency)} more than you hold:` : `Across ${plural(pick.length, "account")} you have ${rupees(total, currency)}:`;
    return [
      lead,
      ...pick.map((x) => `• ${x.name}: ${rupees(BigInt(x.balanceMinor as string), x.currency ?? currency)}`),
    ].join("\n");
  }
  if (q.metric === "recurring") {
    const r = seen.find((x) => "series" in x) as { series: (Record<string, unknown> | string)[] } | undefined;
    const list = (r?.series ?? []).filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null && String(x.status ?? "active") === "active");
    if (list.length === 0) return "You have no repeating payments or subscriptions set up yet. Open Bills to add them, or I can look for them in your transactions.";
    const perMonth = list.reduce((sum, x) => sum + (x.frequency === "monthly" ? BigInt(String(x.amountMinor ?? 0)) : 0n), 0n);
    return [
      `You have ${plural(list.length, "repeating payment")}${perMonth > 0n ? `, about ${rupees(perMonth, currency)} a month of them monthly` : ""}:`,
      ...list.slice(0, 12).map((x) => `• ${String(x.name)}: ${rupees(abs(BigInt(String(x.amountMinor ?? 0))), String(x.currency ?? currency))}${x.frequency ? ` ${String(x.frequency)}` : ""}${x.nextDue ? `, next ${dmy(String(x.nextDue))}` : ""}`),
    ].join("\n");
  }
  const sums = seen.filter((r) => "outMinor" in r && "inMinor" in r) as unknown as Summary[];
  const s = sums[0];
  if (!s) return "I could not read your transactions just now.";
  const what = covering(q);
  const when = q.period ? ` ${q.period.label}` : "";
  const tail = q.defaulted ? " (you did not say which dates, so this is this month)" : "";
  const outM = BigInt(s.outMinor);
  const inM = BigInt(s.inMinor);
  const dirWord = q.direction === "in" ? "received" : "spent";
  const rowsN = q.direction === "in" ? s.inCount : q.direction === "out" ? s.outCount : s.count;
  const sumM = q.direction === "in" ? inM : outM;
  const empty = () => `I found no ${q.direction === "in" ? "money in" : q.direction === "out" ? "spending" : "transactions"}${what ? ` ${what}` : ""}${when || " in your records"}.`;
  // nothing in the dates asked: what the wider look found, so the answer says when it last happened
  const wide = sums.length === 2 && q.metric !== "compare" ? sums[1] : undefined;
  const wideNote = (): string => {
    if (!wide) return "";
    const x = wide.latest[0];
    const total = q.direction === "in" ? BigInt(wide.inMinor) : BigInt(wide.outMinor);
    const n = q.direction === "in" ? wide.inCount : q.direction === "out" ? wide.outCount : wide.count;
    if (!x || n === 0) return " I found none at all in your records either.";
    const ago = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${x.postedOn}T00:00:00Z`)) / 86_400_000);
    return ` The last one was ${rupees(abs(BigInt(x.amountMinor)), currency)}${x.payeeClean || x.payee ? ` to ${x.payeeClean || x.payee}` : ""} on ${dmy(x.postedOn)} (${ago <= 0 ? "today" : ago === 1 ? "yesterday" : `${ago} days ago`}); altogether ${rupees(total, currency)} across ${plural(n, "transaction")}.`;
  };
  const none = () => `${q.yesNo ? "No. " : ""}${empty()}${wideNote()}`;
  const yes = (text: string) => (q.yesNo ? `Yes. ${text}` : text);
  const line = (x: SummaryRow) => {
    const m = BigInt(x.amountMinor);
    // one direction: plain amounts; both: out is marked with a minus, in with a plus
    const shown = q.direction === "any" ? `${m < 0n ? "−" : "+"}${rupees(abs(m), currency)}` : rupees(abs(m), currency);
    return `• ${dmy(x.postedOn)} · ${x.payeeClean || x.payee || "no payee"} · ${shown}`;
  };

  switch (q.metric) {
    case "total": {
      if (q.direction === "any") {
        if (s.count === 0) return none();
        return `${said(q.period, "received")} ${rupees(inM, currency)} (${plural(s.inCount, "payment")}) and spent ${rupees(outM, currency)} (${plural(s.outCount, "payment")})${what ? ` ${what}` : ""}.${tail}`;
      }
      if (rowsN === 0) return none();
      return yes(`${said(q.period, dirWord)} ${rupees(sumM, currency)}${what ? ` ${what}` : ""} across ${plural(rowsN, "transaction")}.${tail}`);
    }
    case "count":
      if (rowsN === 0) return none();
      if (q.direction === "any") return `${said(q.period, "had")} ${plural(s.count, "transaction")}${what ? ` ${what}` : ""}: ${s.inCount} money in (${rupees(inM, currency)}) and ${s.outCount} money out (${rupees(outM, currency)}).${tail}`;
      return yes(`${q.direction === "in" ? "You received money" : "You paid"}${what ? ` ${what}` : ""} ${plural(rowsN, "time")}${when}, ${rupees(sumM, currency)} in all.${tail}`);
    case "average": {
      if (rowsN === 0) return none();
      const p = q.period as Period;
      const months = Math.max(1, Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000 / 30.44));
      // a period shorter than a month is not called "a month": it is said as the period it is
      const spanDays = Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000) + 1;
      const perMonth = spanDays >= 27 ? ` about ${rupees(sumM / BigInt(months), currency)} a month and` : "";
      return `${when ? `Over${when}` : "Overall"}${what ? ` ${what}` : ""} you ${dirWord} ${rupees(sumM, currency)} in ${plural(rowsN, "transaction")}:${perMonth} ${rupees(sumM / BigInt(rowsN), currency)} each.${tail}`;
    }
    case "biggest":
    case "smallest": {
      const rows = q.metric === "biggest" ? s.biggest : s.smallest;
      if (rows.length === 0) return none();
      const head =
        q.n === 1
          ? `Your ${q.metric === "biggest" ? "biggest" : "smallest"} ${q.direction === "in" ? "income" : "expense"}${what ? ` ${what}` : ""}${when} was:`
          : `Your ${Math.min(q.n, rows.length)} ${q.metric === "biggest" ? "biggest" : "smallest"}${what ? ` ${what}` : ""}${when}:`;
      return [head, ...rows.slice(0, q.n).map(line)].join("\n");
    }
    case "last": {
      const x = q.oldest ? s.earliest : s.latest[0];
      if (!x) return none();
      const ago = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${x.postedOn}T00:00:00Z`)) / 86_400_000);
      return `The ${q.oldest ? "earliest" : "most recent"}${what ? ` ${what}` : ""} was ${rupees(abs(BigInt(x.amountMinor)), currency)}${x.payeeClean || x.payee ? ` to ${x.payeeClean || x.payee}` : ""} on ${dmy(x.postedOn)} (${ago <= 0 ? "today" : ago === 1 ? "yesterday" : `${ago} days ago`}).`;
    }
    case "list": {
      if (s.latest.length === 0) return none();
      return [`${q.n === 1 ? "Your latest transaction" : `Your latest ${Math.min(q.n, s.latest.length)} transactions`}${what ? ` ${what}` : ""}${when}:`, ...s.latest.slice(0, q.n).map(line)].join("\n");
    }
    case "saved": {
      if (outM === 0n && inM === 0n) return none();
      const net = inM - outM;
      return `${said(q.period, "received")} ${rupees(inM, currency)} and spent ${rupees(outM, currency)}, so ${net >= 0n ? `you kept ${rupees(net, currency)}${inM > 0n ? ` (${Number((net * 100n) / inM)}% of what came in)` : ""}` : `you spent ${rupees(-net, currency)} more than came in`}.${tail}`;
    }
    case "top": {
      if (s.groups.length === 0) return none();
      const all = sumM;
      const head = `${q.groupBy === "category" ? "By category" : "By payee"}${when}, ${q.direction === "in" ? "money in" : "spending"} of ${rupees(all, currency)}:`;
      return [
        head,
        ...s.groups.slice(0, q.n).map((g) => `• ${g.name}: ${rupees(BigInt(g.totalMinor), currency)} (${all > 0n ? Number((BigInt(g.totalMinor) * 100n) / all) : 0}%, ${plural(g.count, "payment")})`),
        q.defaulted ? "(You did not say which dates, so this is this month.)" : "",
      ]
        .filter(Boolean)
        .join("\n");
    }
    case "compare": {
      const prev = sums[1];
      if (!prev || !q.before || !q.period) return "I could not read both periods just now.";
      const pick = (x: Summary) => BigInt(q.direction === "in" ? x.inMinor : x.outMinor);
      const a = pick(s);
      const b = pick(prev);
      const word = q.direction === "in" ? "money in" : "spending";
      if (a === 0n && b === 0n) return `I found no ${word}${what ? ` ${what}` : ""} in either ${q.period.label} or ${q.before.label}.`;
      const diff = a - b;
      const pct = b > 0n ? ` (${Number((abs(diff) * 100n) / b)}%)` : "";
      return `${q.period.label.replace(/^./, (c) => c.toUpperCase())}: ${rupees(a, currency)}; ${q.before.label}: ${rupees(b, currency)}. ${diff === 0n ? "The same." : `${q.direction === "in" ? (diff > 0n ? "Up" : "Down") : diff > 0n ? "Spending is up" : "Spending is down"} ${rupees(abs(diff), currency)}${pct}${what ? ` ${what}` : ""}.`}`;
    }
    default:
      return "I could not work that out.";
  }
}

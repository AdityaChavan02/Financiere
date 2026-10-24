/**
 * A small model that learns from one household's own categorised history (plan v3, A5 and A6).
 *
 * Every categorised line is a training example. A new line that no rule, learned choice or dictionary entry answers
 * is scored against the categories the household has used, from the words of its payee, the size of the amount, the
 * direction of the money and whether the payment recurs (A6: a bill or subscription repeats even when its name is
 * unreadable). It answers only when it is clearly sure: enough examples, at least one payee word it has used before, and a
 * clear lead over the next category. Otherwise it says nothing, and the line stays for the person to decide.
 *
 * Multinomial naive Bayes with Laplace smoothing. Deterministic, dependency-free, and fast enough to retrain on each
 * import: it reads only this household's data and never leaves the computer.
 */
import { normaliseText } from "./merchantDictionary.js";

export interface ModelExample {
  text: string;
  amountMinor: bigint;
  categoryId: string;
  /** true when the same payee pays about every month (see `recurringPayees`) */
  recurring?: boolean;
}

export interface ModelGuess {
  categoryId: string;
  /** how sure, 0..MAX_CONFIDENCE: the share of certainty the lead over the next category buys */
  confidence: number;
  /** how many times more likely this category is than the next one, in natural-log units */
  lead: number;
  /** how many examples the chosen category was learned from */
  examples: number;
}

export interface HouseholdModel {
  categories: Map<string, { count: number; tokens: Map<string, number>; tokenTotal: number }>;
  vocabulary: Set<string>;
  total: number;
}

/** Words that say how the money moved, not whom it went to. */
const STOP = new Set([
  "upi",
  "dr",
  "cr",
  "the",
  "and",
  "transfer",
  "payment",
  "pay",
  "ref",
  "utr",
  "rrn",
  "imps",
  "neft",
  "rtgs",
  "pos",
  "card",
  "ecom",
  "bank",
  "for",
  "from",
  "via",
  "you",
  "your",
  "ind",
  "india",
  "pvt",
  "ltd",
]);

const MIN_EXAMPLES = 2;
/**
 * The best category must be at least this many times more likely than the next (natural-log units, about 2.2 times).
 * Chosen on the leave-one-merchant-out run: at 0.2 to 0.6 it answered 16 payees and got 12 right, which is too many
 * wrong answers; at 0.8 and above it got every answer right, though it answers few. ponytail: the lead is a naive
 * Bayes score, not a calibrated probability; re-measure when a household's real history is available.
 */
const MIN_LEAD = 0.8;
const MAX_CONFIDENCE = 0.85;

/** Tokens for one line: its payee words, the money's direction, the size band and whether it recurs. */
export function featuresOf(text: string, amountMinor: bigint, recurring = false): string[] {
  // the bank domain of a handle ("@ybl") says which app paid, not whom: it is not a payee word
  const words = normaliseText(text.replace(/@[a-z]+/gi, " "))
    .trim()
    .split(" ")
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOP.has(w));
  const rupees = (amountMinor < 0n ? -amountMinor : amountMinor) / 100n;
  const band = rupees === 0n ? 0 : rupees.toString().length;
  const out = [...words, `dir:${amountMinor < 0n ? "out" : "in"}`, `band:${band}`];
  if (recurring) out.push("rec:yes");
  return out;
}

/** Payees that pay about once a month, by payee key: at least three payments, roughly thirty days apart. */
export function recurringPayees(
  payments: readonly { payee: string; postedOn: string }[],
): Set<string> {
  const byPayee = new Map<string, number[]>();
  for (const p of payments) {
    const day = Math.round(Date.parse(`${p.postedOn}T00:00:00Z`) / 86_400_000);
    byPayee.set(p.payee, [...(byPayee.get(p.payee) ?? []), day]);
  }
  const recurring = new Set<string>();
  for (const [payee, days] of byPayee) {
    if (days.length < 3) continue;
    const sorted = [...days].sort((a, b) => a - b);
    const gaps = sorted.slice(1).map((d, i) => d - (sorted[i] as number));
    const monthly = gaps.filter((g) => g >= 25 && g <= 35).length;
    if (monthly / gaps.length >= 0.7) recurring.add(payee);
  }
  return recurring;
}

export function trainHouseholdModel(examples: readonly ModelExample[]): HouseholdModel {
  const model: HouseholdModel = { categories: new Map(), vocabulary: new Set(), total: 0 };
  for (const ex of examples) {
    let cat = model.categories.get(ex.categoryId);
    if (!cat) {
      cat = { count: 0, tokens: new Map(), tokenTotal: 0 };
      model.categories.set(ex.categoryId, cat);
    }
    cat.count++;
    model.total++;
    for (const token of featuresOf(ex.text, ex.amountMinor, ex.recurring)) {
      cat.tokens.set(token, (cat.tokens.get(token) ?? 0) + 1);
      cat.tokenTotal++;
      model.vocabulary.add(token);
    }
  }
  return model;
}

/**
 * The category this model is sure of for a line, or null. `allowed` filters categories first (money direction), so a
 * model never files money going out under an income category.
 */
export function guessCategory(
  model: HouseholdModel,
  line: { text: string; amountMinor: bigint; recurring?: boolean },
  allowed: (categoryId: string) => boolean = () => true,
): ModelGuess | null {
  // a word the household has never used says nothing either way, so it is left out of the scoring. Scoring it would
  // favour whichever category has the most examples. And a line with no payee word the household has used is no
  // evidence at all: the amount band and direction alone are shared by most categories.
  const seen = featuresOf(line.text, line.amountMinor, line.recurring).filter((f) => model.vocabulary.has(f));
  const payeeWordSeen = seen.some((f) => !f.startsWith("dir:") && !f.startsWith("band:") && !f.startsWith("rec:"));
  if (!payeeWordSeen) return null;
  const features = seen;
  const V = Math.max(1, model.vocabulary.size);
  const scored: { id: string; logScore: number; examples: number }[] = [];
  for (const [id, cat] of model.categories) {
    if (!allowed(id)) continue;
    let logScore = Math.log(cat.count / model.total);
    for (const f of features) {
      logScore += Math.log(((cat.tokens.get(f) ?? 0) + 1) / (cat.tokenTotal + V));
    }
    scored.push({ id, logScore, examples: cat.count });
  }
  if (scored.length === 0) return null;
  scored.sort((a, b) => b.logScore - a.logScore);
  const top = scored[0] as (typeof scored)[number];
  // with a single category to choose from there is no runner-up, so the lead is taken as the full score
  const runnerUp = scored[1]?.logScore ?? top.logScore - MIN_LEAD * 2;
  const lead = top.logScore - runnerUp;
  if (top.examples < MIN_EXAMPLES || lead < MIN_LEAD) return null;
  return {
    categoryId: top.id,
    confidence: Math.min(MAX_CONFIDENCE, 1 - Math.exp(-lead)),
    lead,
    examples: top.examples,
  };
}

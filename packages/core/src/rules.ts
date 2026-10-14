/**
 * Categorisation rules: "if the payee contains SWIGGY then category = Food".
 *
 * Deterministic by design (no model needed): rules are checked in ascending `priority`; the first
 * active rule that matches wins. Matching is case- and accent-insensitive on normalised text.
 * An AI layer can *propose* rules or categories, but what actually runs is always this engine, so
 * every categorisation is explainable ("rule #4: payee contains SWIGGY").
 */

export type RuleField = "payee" | "memo" | "amount";
export type RuleOp = "contains" | "equals" | "starts_with" | "regex" | "gt" | "lt";

export interface Rule {
  id: string;
  priority: number;
  active: boolean;
  field: RuleField;
  op: RuleOp;
  value: string;
  categoryId: string;
}

export interface RuleSubject {
  payee: string;
  memo: string;
  /** Signed minor units; for amount rules the comparison uses the absolute value. */
  amountMinor: bigint;
}

/** Lower-case, strip accents and collapse whitespace/punctuation noise common in bank narrations. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9@.\-+/ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A rule's regex is user text: refuse patterns that are invalid or obviously catastrophic. */
export function compileSafeRegex(pattern: string): RegExp | null {
  if (pattern.length === 0 || pattern.length > 200) return null;
  // nested quantifiers like (a+)+ , (a*)* , (.+)* are the classic ReDoS shapes
  if (/\([^)]*[+*][^)]*\)[+*{]/.test(pattern)) return null;
  try {
    return new RegExp(pattern, "i");
  } catch {
    return null;
  }
}

export function ruleMatches(rule: Rule, subject: RuleSubject): boolean {
  if (!rule.active) return false;
  if (rule.field === "amount") {
    const abs = subject.amountMinor < 0n ? -subject.amountMinor : subject.amountMinor;
    let target: bigint;
    try {
      target = BigInt(rule.value);
    } catch {
      return false;
    }
    if (rule.op === "gt") return abs > target;
    if (rule.op === "lt") return abs < target;
    if (rule.op === "equals") return abs === target;
    return false;
  }
  const haystackRaw = rule.field === "payee" ? subject.payee : subject.memo;
  if (rule.op === "regex") {
    const re = compileSafeRegex(rule.value);
    return re ? re.test(haystackRaw) : false;
  }
  const hay = normalizeText(haystackRaw);
  const needle = normalizeText(rule.value);
  if (needle === "") return false;
  switch (rule.op) {
    case "contains":
      return hay.includes(needle);
    case "equals":
      return hay === needle;
    case "starts_with":
      return hay.startsWith(needle);
    default:
      return false;
  }
}

export interface CategorizeResult {
  categoryId: string;
  ruleId: string;
}

/** First matching active rule by priority (ties broken by id for determinism), or null. */
export function categorize(rules: readonly Rule[], subject: RuleSubject): CategorizeResult | null {
  const ordered = [...rules].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const rule of ordered) {
    if (ruleMatches(rule, subject)) return { categoryId: rule.categoryId, ruleId: rule.id };
  }
  return null;
}

/**
 * Suggest a rule from a user correction: if the same payee has been manually categorised
 * `minOccurrences` times with the same category and no rule covers it, propose "payee contains X".
 */
export function suggestRules(
  corrections: readonly { payee: string; categoryId: string }[],
  existing: readonly Rule[],
  minOccurrences = 2,
): { value: string; categoryId: string; count: number }[] {
  const counts = new Map<string, { value: string; categoryId: string; count: number }>();
  for (const c of corrections) {
    const key = normalizeText(c.payee);
    if (key.length < 3) continue;
    const k = `${key}|${c.categoryId}`;
    const cur = counts.get(k) ?? { value: key, categoryId: c.categoryId, count: 0 };
    cur.count += 1;
    counts.set(k, cur);
  }
  return [...counts.values()]
    .filter((s) => s.count >= minOccurrences)
    .filter(
      (s) =>
        !existing.some(
          (r) => r.field === "payee" && r.op === "contains" && normalizeText(r.value) === s.value,
        ),
    )
    .sort((a, b) => b.count - a.count);
}

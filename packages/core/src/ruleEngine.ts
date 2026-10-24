/**
 * The rules engine: "when a transaction looks like this, do that".
 *
 * A rule has a condition tree (all/any of conditions, with one level of nested groups) and a list of
 * actions. Rules run in order; the first rule to set an attribute on a transaction owns it, a rule can
 * stop everything after it, and attributes a person has set by hand are never overwritten unless asked.
 */
import { normalizeText, wordsOf } from "./rules.js";

// ------------------------------------------------------------------ conditions
export const TEXT_FIELDS = ["payee", "memo", "notes"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];
/** "has_word" is the everyday one: the words must appear whole ("ola" is not in "coca cola"); "contains" matches letters anywhere. */
export type TextOp = "has_word" | "contains" | "equals" | "starts_with" | "is_empty";
export type NumberOp = "gt" | "gte" | "lt" | "lte" | "equals";
export type SelectOp = "equals" | "not_equals";

export type Condition =
  | { field: TextField; op: TextOp; value?: string }
  | { field: "amount"; op: NumberOp; value: string }
  | { field: "type"; op: "equals"; value: "income" | "expense" | "transfer" }
  | { field: "merchant" | "category" | "tag" | "account"; op: SelectOp; value: string };

export interface ConditionGroup {
  match: "all" | "any";
  items: (Condition | ConditionGroup)[];
}

export function isGroup(x: Condition | ConditionGroup): x is ConditionGroup {
  return "items" in x;
}

// ------------------------------------------------------------------ actions
export type Action =
  | { type: "set_category"; categoryId: string }
  | { type: "add_tags"; tagIds: string[] }
  | { type: "set_merchant"; merchantId: string }
  | { type: "set_payee"; value: string }
  | { type: "exclude" }
  | { type: "set_kind"; kind: RuleKind };

/** What a rule can mark a transaction as: ordinary, a one-off, or saving/investing (a SIP is saved, not spent). */
export type RuleKind = "standard" | "one_time" | "investment_contribution";
export const RULE_KINDS: readonly RuleKind[] = ["standard", "one_time", "investment_contribution"];

export type Attribute = "category" | "tags" | "merchant" | "payee" | "excluded" | "kind";

export function attributeOf(a: Action): Attribute {
  switch (a.type) {
    case "set_category":
      return "category";
    case "add_tags":
      return "tags";
    case "set_merchant":
      return "merchant";
    case "set_payee":
      return "payee";
    case "exclude":
      return "excluded";
    case "set_kind":
      return "kind";
  }
}

export interface EngineRule {
  id: string;
  name: string;
  active: boolean;
  conditions: ConditionGroup;
  actions: Action[];
  stopProcessing: boolean;
  effectiveDate: string | null;
}

export interface TxFacts {
  payee: string;
  memo: string;
  notes: string;
  amountMinor: bigint;
  isTransfer: boolean;
  kind: string;
  merchantId: string | null;
  categoryId: string | null;
  tagIds: readonly string[];
  accountId: string;
  postedOn: string;
}

// ------------------------------------------------------------------ evaluation
const TRANSFER_KINDS = new Set(["cc_payment", "loan_payment", "investment_contribution"]);

function textMatches(op: TextOp, value: string, actual: string): boolean {
  const hay = normalizeText(actual);
  const needle = normalizeText(value);
  switch (op) {
    case "is_empty":
      return hay === "";
    case "contains":
      return needle !== "" && hay.includes(needle);
    case "equals":
      return needle !== "" && hay === needle;
    case "starts_with":
      return needle !== "" && hay.startsWith(needle);
    case "has_word": {
      const want = wordsOf(value);
      if (want.length === 0) return false;
      const have = wordsOf(actual);
      for (let i = 0; i + want.length <= have.length; i++) {
        if (want.every((w, j) => have[i + j] === w)) return true;
      }
      return false;
    }
    default:
      return false; // an operator this version no longer has (an old pattern rule) matches nothing, never everything
  }
}

export function conditionMatches(c: Condition, t: TxFacts): boolean {
  switch (c.field) {
    case "payee":
    case "memo":
    case "notes":
      return textMatches(c.op, c.value ?? "", t[c.field]);
    case "amount": {
      let want: bigint;
      try {
        want = BigInt(c.value);
      } catch {
        return false;
      }
      const abs = t.amountMinor < 0n ? -t.amountMinor : t.amountMinor;
      switch (c.op) {
        case "gt":
          return abs > want;
        case "gte":
          return abs >= want;
        case "lt":
          return abs < want;
        case "lte":
          return abs <= want;
        case "equals":
          return abs === want;
      }
      return false;
    }
    case "type": {
      const transfer = t.isTransfer || TRANSFER_KINDS.has(t.kind);
      if (c.value === "transfer") return transfer;
      if (transfer) return false;
      return c.value === "income" ? t.amountMinor > 0n : t.amountMinor < 0n;
    }
    case "merchant": {
      const is = c.value === "none" ? t.merchantId === null : t.merchantId === c.value;
      return c.op === "equals" ? is : !is;
    }
    case "category": {
      const is = c.value === "none" ? t.categoryId === null : t.categoryId === c.value;
      return c.op === "equals" ? is : !is;
    }
    case "tag": {
      const is = c.value === "none" ? t.tagIds.length === 0 : t.tagIds.includes(c.value);
      return c.op === "equals" ? is : !is;
    }
    case "account": {
      const is = t.accountId === c.value;
      return c.op === "equals" ? is : !is;
    }
  }
}

export function groupMatches(g: ConditionGroup, t: TxFacts): boolean {
  if (g.items.length === 0) return false; // a rule with no conditions matches nothing, never everything
  const test = (x: Condition | ConditionGroup) => (isGroup(x) ? groupMatches(x, t) : conditionMatches(x, t));
  return g.match === "all" ? g.items.every(test) : g.items.some(test);
}

export interface Changes {
  categoryId?: string;
  addTagIds?: string[];
  merchantId?: string;
  payee?: string;
  excluded?: true;
  kind?: RuleKind;
}

export interface ApplyOutcome {
  changes: Changes;
  /** Rules that matched, in order, with what each one changed. */
  matched: { ruleId: string; applied: Attribute[]; skipped: Attribute[] }[];
}

/**
 * Run an ordered rule list over one transaction. `locked` are attributes a person set by hand.
 * Attributes already claimed by an earlier rule are skipped; a stop rule ends processing.
 */
export function applyRules(
  rules: readonly EngineRule[],
  t: TxFacts,
  opts: { locked?: ReadonlySet<Attribute>; ignoreLocks?: boolean } = {},
): ApplyOutcome {
  const changes: Changes = {};
  const claimed = new Set<Attribute>();
  const matched: ApplyOutcome["matched"] = [];
  // later rules see the effect of earlier ones (a tag added by rule 1 can satisfy rule 2)
  const facts: TxFacts = { ...t, tagIds: [...t.tagIds] };

  for (const rule of rules) {
    if (!rule.active) continue;
    if (rule.effectiveDate && t.postedOn < rule.effectiveDate) continue;
    if (!groupMatches(rule.conditions, facts)) continue;

    const applied: Attribute[] = [];
    const skipped: Attribute[] = [];
    for (const a of rule.actions) {
      const attr = attributeOf(a);
      if (claimed.has(attr) || (!opts.ignoreLocks && opts.locked?.has(attr))) {
        skipped.push(attr);
        continue;
      }
      claimed.add(attr);
      applied.push(attr);
      switch (a.type) {
        case "set_category":
          changes.categoryId = a.categoryId;
          facts.categoryId = a.categoryId;
          break;
        case "add_tags":
          changes.addTagIds = [...new Set([...(changes.addTagIds ?? []), ...a.tagIds])];
          facts.tagIds = [...new Set([...facts.tagIds, ...a.tagIds])];
          break;
        case "set_merchant":
          changes.merchantId = a.merchantId;
          facts.merchantId = a.merchantId;
          break;
        case "set_payee":
          changes.payee = a.value;
          facts.payee = a.value;
          break;
        case "exclude":
          changes.excluded = true;
          break;
        case "set_kind":
          changes.kind = a.kind;
          facts.kind = a.kind;
          break;
      }
    }
    matched.push({ ruleId: rule.id, applied, skipped });
    if (rule.stopProcessing) break;
  }
  return { changes, matched };
}

// ------------------------------------------------------------------ validation
const MAX_ITEMS = 20;

/** Returns a human-readable problem, or null when the rule is sound. */
export function validateRuleShape(conditions: ConditionGroup, actions: readonly Action[]): string | null {
  if (!conditions || !Array.isArray(conditions.items) || conditions.items.length === 0) {
    return "Add at least one condition";
  }
  if (conditions.items.length > MAX_ITEMS) return "Too many conditions";

  const checkCondition = (c: Condition): string | null => {
    switch (c.field) {
      case "payee":
      case "memo":
      case "notes":
        if (!["has_word", "contains", "equals", "starts_with", "is_empty"].includes(c.op))
          return "Unknown text comparison";
        if (c.op !== "is_empty" && !(c.value ?? "").trim()) return "A text condition needs a value";
        if ((c.value ?? "").length > 200) return "A condition value is too long";
        return null;
      case "amount":
        if (!["gt", "gte", "lt", "lte", "equals"].includes(c.op)) return "Unknown amount comparison";
        if (!/^\d{1,16}$/.test(c.value)) return "Amounts are whole numbers of minor units";
        return null;
      case "type":
        return ["income", "expense", "transfer"].includes(c.value)
          ? null
          : "Type must be income, expense or transfer";
      case "merchant":
      case "category":
      case "tag":
      case "account":
        if (!["equals", "not_equals"].includes(c.op)) return "Unknown comparison";
        return c.value ? null : "Choose a value";
      default:
        return "Unknown condition";
    }
  };

  const checkGroup = (g: ConditionGroup, depth: number): string | null => {
    if (g.match !== "all" && g.match !== "any") return "Match must be all or any";
    if (g.items.length === 0) return "A group cannot be empty";
    for (const item of g.items) {
      if (isGroup(item)) {
        if (depth >= 1) return "Groups cannot be nested inside groups";
        const e = checkGroup(item, depth + 1);
        if (e) return e;
      } else {
        const e = checkCondition(item);
        if (e) return e;
      }
    }
    return null;
  };

  const e = checkGroup(conditions, 0);
  if (e) return e;

  if (actions.length === 0) return "Add at least one action";
  if (actions.length > 10) return "Too many actions";
  const seen = new Set<string>();
  for (const a of actions) {
    if (seen.has(a.type)) return "Each action can be used once per rule";
    seen.add(a.type);
    if (a.type === "set_category" && !a.categoryId) return "Choose a category";
    if (a.type === "add_tags" && (!Array.isArray(a.tagIds) || a.tagIds.length === 0))
      return "Choose at least one tag";
    if (a.type === "set_merchant" && !a.merchantId) return "Choose a merchant";
    if (a.type === "set_payee" && (!a.value.trim() || a.value.length > 200)) return "Enter the new name";
    if (a.type === "set_kind" && !RULE_KINDS.includes(a.kind)) return "Unknown kind";
  }
  return null;
}

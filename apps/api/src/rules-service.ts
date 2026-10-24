/**
 * Rules: load a household's rules into the engine, run them over transactions, and keep a history of
 * what each run did. The engine itself (matching, ordering, claims, locks) is pure and lives in core.
 */
import {
  type Action,
  type Attribute,
  applyRules,
  type Changes,
  type ConditionGroup,
  type EngineRule,
  type TxFacts,
} from "@financer/core";
import type { Queryable } from "./db.js";

interface RuleRow {
  id: string;
  name: string;
  active: boolean;
  conditions: ConditionGroup;
  actions: Action[];
  stop_processing: boolean;
  effective_date: string | null;
}

/** A category's kind has to fit the direction of the money: income in, expense out, transfers either way. */
export function kindFitsSign(kind: string, amountMinor: string | bigint): boolean {
  const n = BigInt(amountMinor);
  return kind === "transfer" || n === 0n || (n > 0n ? kind === "income" : kind === "expense");
}

const TEXT = new Set(["payee", "memo", "notes"]);
/** The lone text condition of a rule, when that is all it asks (anything more makes a subset check unsafe). */
function loneText(r: EngineRule) {
  const only = r.conditions.items.length === 1 ? r.conditions.items[0] : undefined;
  if (!only || "items" in only || !TEXT.has(only.field) || !("value" in only) || !only.value) return null;
  return { field: only.field, op: only.op, value: only.value.toLowerCase() };
}
const categoryOf = (r: EngineRule) => r.actions.find((a) => a.type === "set_category")?.categoryId ?? null;

/**
 * Rules that can never win: an earlier rule asks only "contains X" on the same field, the later one only needs text
 * that contains X, and they file under different categories. Whole-condition check only, so it never cries wolf.
 * Rules must be given in the order they run.
 */
export function shadowWarnings(rules: readonly EngineRule[]): { ruleId: string; message: string }[] {
  const out: { ruleId: string; message: string }[] = [];
  rules.forEach((later, j) => {
    const l = loneText(later);
    if (!l || !["contains", "equals", "starts_with"].includes(l.op)) return;
    for (const earlier of rules.slice(0, j)) {
      const e = loneText(earlier);
      if (e?.op !== "contains" || e.field !== l.field || !l.value.includes(e.value)) continue;
      const [ce, cl] = [categoryOf(earlier), categoryOf(later)];
      if (!ce || !cl || ce === cl) continue;
      const [a, b] = [earlier.name || "An earlier rule", later.name || "this rule"];
      out.push({
        ruleId: later.id,
        message: `"${a}" comes first and already catches everything "${b}" looks for, under a different category, so "${b}" may never apply.`,
      });
      break;
    }
  });
  return out;
}

export interface DraftPreview {
  matched: number;
  wouldChange: number;
  /** the different payees it would catch, most transactions first, so surprises show */
  payees: { payee: string; count: number }[];
  sample: { id: string; payee: string; postedOn: string; amountMinor: string }[];
}

/** A rule that is not saved yet, tried on the household's transactions (the newest 20,000), changing nothing. */
export async function previewDraftRule(
  db: Queryable,
  householdId: string,
  conditions: ConditionGroup,
  actions: Action[],
): Promise<DraftPreview> {
  const draft: EngineRule = {
    id: "draft",
    name: "",
    active: true,
    conditions,
    actions,
    stopProcessing: false,
    effectiveDate: null,
  };
  const { rows } = await db.query<FactRow & { posted_on: string }>(
    `SELECT t.id, t.payee, t.memo, t.notes, t.amount_minor::text, t.is_transfer, t.kind, t.merchant_id, t.category_id,
            t.account_id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.locked_attrs, t.excluded,
            COALESCE((SELECT array_agg(x.tag_id::text) FROM transaction_tags x WHERE x.transaction_id = t.id), '{}') AS tag_ids
       FROM transactions t WHERE t.household_id = $1 AND NOT t.is_split
      ORDER BY t.posted_on DESC, t.id DESC LIMIT 20000`,
    [householdId],
  );
  const out: DraftPreview = { matched: 0, wouldChange: 0, payees: [], sample: [] };
  const byPayee = new Map<string, number>();
  for (const r of rows) {
    const facts: TxFacts = {
      payee: r.payee,
      memo: r.memo,
      notes: r.notes,
      amountMinor: BigInt(r.amount_minor),
      isTransfer: r.is_transfer,
      kind: r.kind,
      merchantId: r.merchant_id,
      categoryId: r.category_id,
      tagIds: r.tag_ids,
      accountId: r.account_id,
      postedOn: r.posted_on,
    };
    const res = applyRules([draft], facts, { locked: new Set(r.locked_attrs as Attribute[]) });
    if (res.matched.length === 0) continue;
    out.matched++;
    const c = res.changes;
    if (
      (c.categoryId !== undefined && c.categoryId !== r.category_id) ||
      (c.kind !== undefined && c.kind !== r.kind) ||
      (c.merchantId !== undefined && c.merchantId !== r.merchant_id) ||
      (c.excluded && !r.excluded)
    )
      out.wouldChange++;
    const label = r.payee.trim().slice(0, 60);
    byPayee.set(label, (byPayee.get(label) ?? 0) + 1);
    if (out.sample.length < 5)
      out.sample.push({ id: r.id, payee: r.payee, postedOn: r.posted_on, amountMinor: r.amount_minor });
  }
  out.payees = [...byPayee.entries()]
    .map(([payee, count]) => ({ payee, count }))
    .sort((x, y) => y.count - x.count)
    .slice(0, 12);
  return out;
}

/** Rules in the order they run: by priority, then creation. */
export async function loadEngineRules(
  db: Queryable,
  householdId: string,
  only?: { includeInactiveIds?: string[] },
): Promise<EngineRule[]> {
  const { rows } = await db.query<RuleRow>(
    `SELECT id, name, active, conditions, actions, stop_processing, to_char(effective_date,'YYYY-MM-DD') AS effective_date
       FROM rules
      WHERE household_id = $1 AND (active OR id = ANY($2::uuid[]))
      ORDER BY priority, created_at, id`,
    [householdId, only?.includeInactiveIds ?? []],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    active: true, // already filtered to what should run
    conditions: r.conditions,
    actions: r.actions,
    stopProcessing: r.stop_processing,
    effectiveDate: r.effective_date,
  }));
}

/** The first category the rules would give a payment that is not stored yet (used while importing). */
export function pickCategory(
  rules: readonly EngineRule[],
  payee: string,
  memo: string,
  amountMinor: bigint,
  ctx: { postedOn?: string; accountId?: string } = {},
): string | null {
  const facts: TxFacts = {
    payee,
    memo,
    notes: "",
    amountMinor,
    isTransfer: false,
    kind: "standard",
    merchantId: null,
    categoryId: null,
    tagIds: [],
    accountId: ctx.accountId ?? "",
    postedOn: ctx.postedOn ?? "9999-12-31",
  };
  return applyRules(rules, facts).changes.categoryId ?? null;
}

export async function loadRules(db: Queryable, householdId: string): Promise<EngineRule[]> {
  return loadEngineRules(db, householdId);
}

export interface RunScope {
  /** Only these transactions. */
  ids?: string[];
  importBatchId?: string;
  /** Only transactions that have no category yet. */
  uncategorizedOnly?: boolean;
  /** Run only this rule's own actions (a manual "run this rule"), still honouring rules above it. */
  onlyRuleId?: string;
  ignoreLocks?: boolean;
  /** Count what would change without changing it. */
  dryRun?: boolean;
  /** Write a run record per rule that matched. */
  record?: "manual" | "auto" | "import" | "bulk";
}

export interface RunSummary {
  processed: number;
  modified: number;
  perRule: Map<string, { name: string; matched: number; modified: number }>;
  sample: { id: string; payee: string; changes: Changes }[];
}

interface FactRow {
  id: string;
  payee: string;
  memo: string;
  notes: string;
  amount_minor: string;
  is_transfer: boolean;
  kind: string;
  merchant_id: string | null;
  category_id: string | null;
  account_id: string;
  posted_on: string;
  locked_attrs: string[];
  tag_ids: string[];
  excluded: boolean;
}

const CHUNK = 2000;

/** Run the household's rules over transactions in scope and (unless dry-run) write the changes. */
export async function runRules(
  db: Queryable,
  householdId: string,
  scope: RunScope = {},
): Promise<RunSummary> {
  const rules = await loadEngineRules(db, householdId, {
    includeInactiveIds: scope.onlyRuleId ? [scope.onlyRuleId] : [],
  });
  const summary: RunSummary = { processed: 0, modified: 0, perRule: new Map(), sample: [] };
  if (rules.length === 0) return summary;
  const nameOf = new Map(rules.map((r) => [r.id, r.name]));
  const categoryKind = new Map(
    (
      await db.query<{ id: string; kind: string }>(
        "SELECT id, kind FROM categories WHERE household_id = $1",
        [householdId],
      )
    ).rows.map((c) => [c.id, c.kind]),
  );

  // with a single-rule run, the rules ABOVE it still claim attributes, the ones below never run
  let effective = rules;
  if (scope.onlyRuleId) {
    const idx = rules.findIndex((r) => r.id === scope.onlyRuleId);
    effective = idx === -1 ? [] : rules.slice(0, idx + 1);
  }

  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const where = ["t.household_id = $1", "t.id > $2", "NOT t.is_split"];
    const params: unknown[] = [householdId, after];
    if (scope.ids) {
      params.push(scope.ids);
      where.push(`t.id = ANY($${params.length}::uuid[])`);
    }
    if (scope.importBatchId) {
      params.push(scope.importBatchId);
      where.push(`t.import_batch_id = $${params.length}`);
    }
    if (scope.uncategorizedOnly) where.push("t.category_id IS NULL AND NOT t.is_transfer");
    params.push(CHUNK);
    const { rows } = await db.query<FactRow>(
      `SELECT t.id, t.payee, t.memo, t.notes, t.amount_minor::text, t.is_transfer, t.kind, t.merchant_id, t.category_id,
              t.account_id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.locked_attrs, t.excluded,
              COALESCE((SELECT array_agg(x.tag_id::text) FROM transaction_tags x WHERE x.transaction_id = t.id), '{}') AS tag_ids
         FROM transactions t WHERE ${where.join(" AND ")} ORDER BY t.id LIMIT $${params.length}`,
      params,
    );
    if (rows.length === 0) break;
    after = rows[rows.length - 1]?.id as string;

    const setCategory = new Map<string, string[]>();
    const setMerchant = new Map<string, string[]>();
    const setKind = new Map<string, string[]>();
    const setPayee = new Map<string, string[]>();
    const exclude: string[] = [];
    const tagPairs: { tx: string; tag: string }[] = [];
    const push = (m: Map<string, string[]>, key: string, id: string) => {
      const l = m.get(key);
      if (l) l.push(id);
      else m.set(key, [id]);
    };

    for (const r of rows) {
      summary.processed++;
      const facts: TxFacts = {
        payee: r.payee,
        memo: r.memo,
        notes: r.notes,
        amountMinor: BigInt(r.amount_minor),
        isTransfer: r.is_transfer,
        kind: r.kind,
        merchantId: r.merchant_id,
        categoryId: r.category_id,
        tagIds: r.tag_ids,
        accountId: r.account_id,
        postedOn: r.posted_on,
      };
      const out = applyRules(effective, facts, {
        locked: new Set(r.locked_attrs as Attribute[]),
        ignoreLocks: scope.ignoreLocks,
      });
      // for a single-rule run, keep only what that rule itself set
      let changes = out.changes;
      let matchedRules = out.matched;
      if (scope.onlyRuleId) {
        const mine = out.matched.find((m) => m.ruleId === scope.onlyRuleId);
        matchedRules = mine ? [mine] : [];
        changes = filterChanges(out.changes, new Set<Attribute>(mine?.applied ?? []));
      }

      // only count what really differs from the stored value
      const real: Changes = {};
      // a rule never files money under a category of the wrong direction; the rest of the rule still applies
      if (
        changes.categoryId !== undefined &&
        changes.categoryId !== r.category_id &&
        kindFitsSign(categoryKind.get(changes.categoryId) ?? "transfer", r.amount_minor)
      )
        real.categoryId = changes.categoryId;
      if (changes.merchantId !== undefined && changes.merchantId !== r.merchant_id)
        real.merchantId = changes.merchantId;
      if (changes.payee !== undefined && changes.payee !== r.payee) real.payee = changes.payee;
      if (changes.excluded && !r.excluded) real.excluded = true;
      if (changes.kind !== undefined && changes.kind !== r.kind) real.kind = changes.kind;
      const newTags = (changes.addTagIds ?? []).filter((t) => !r.tag_ids.includes(t));
      if (newTags.length > 0) real.addTagIds = newTags;
      const changed = Object.keys(real).length > 0;

      for (const m of matchedRules) {
        const e = summary.perRule.get(m.ruleId) ?? {
          name: nameOf.get(m.ruleId) ?? "",
          matched: 0,
          modified: 0,
        };
        e.matched++;
        if (changed && m.applied.length > 0) e.modified++;
        summary.perRule.set(m.ruleId, e);
      }
      if (!changed) continue;
      summary.modified++;
      if (summary.sample.length < 5) summary.sample.push({ id: r.id, payee: r.payee, changes: real });
      if (scope.dryRun) continue;

      if (real.categoryId) push(setCategory, real.categoryId, r.id);
      if (real.merchantId) push(setMerchant, real.merchantId, r.id);
      if (real.kind) push(setKind, real.kind, r.id);
      if (real.payee) push(setPayee, real.payee, r.id);
      if (real.excluded) exclude.push(r.id);
      for (const tag of real.addTagIds ?? []) tagPairs.push({ tx: r.id, tag });
    }

    if (!scope.dryRun) {
      for (const [cat, ids] of setCategory) {
        await db.query(
          "UPDATE transactions SET category_id = $1, categorized_by = 'rule', updated_at = now() WHERE household_id = $2 AND id = ANY($3::uuid[])",
          [cat, householdId, ids],
        );
      }
      for (const [m, ids] of setMerchant) {
        await db.query(
          "UPDATE transactions SET merchant_id = $1, updated_at = now() WHERE household_id = $2 AND id = ANY($3::uuid[])",
          [m, householdId, ids],
        );
      }
      for (const [k, ids] of setKind) {
        await db.query(
          "UPDATE transactions SET kind = $1, updated_at = now() WHERE household_id = $2 AND id = ANY($3::uuid[])",
          [k, householdId, ids],
        );
      }
      for (const [p, ids] of setPayee) {
        await db.query(
          "UPDATE transactions SET payee = $1, updated_at = now() WHERE household_id = $2 AND id = ANY($3::uuid[])",
          [p, householdId, ids],
        );
      }
      if (exclude.length > 0) {
        await db.query(
          "UPDATE transactions SET excluded = true, updated_at = now() WHERE household_id = $1 AND id = ANY($2::uuid[])",
          [householdId, exclude],
        );
      }
      if (tagPairs.length > 0) {
        await db.query(
          `INSERT INTO transaction_tags (transaction_id, tag_id)
           SELECT a, b FROM unnest($1::uuid[], $2::uuid[]) AS t(a, b)
           WHERE EXISTS (SELECT 1 FROM tags g WHERE g.id = t.b AND g.household_id = $3)
           ON CONFLICT DO NOTHING`,
          [tagPairs.map((p) => p.tx), tagPairs.map((p) => p.tag), householdId],
        );
      }
    }
    if (rows.length < CHUNK) break;
  }

  // running one rule by hand should always leave a trace, even when nothing matched
  if (scope.onlyRuleId && !summary.perRule.has(scope.onlyRuleId)) {
    summary.perRule.set(scope.onlyRuleId, {
      name: nameOf.get(scope.onlyRuleId) ?? "",
      matched: 0,
      modified: 0,
    });
  }
  if (!scope.dryRun && scope.record) {
    for (const [ruleId, v] of summary.perRule) {
      await db.query(
        `INSERT INTO rule_runs (household_id, rule_id, rule_name, execution, status, matched, modified)
         VALUES ($1,$2,$3,$4,'success',$5,$6)`,
        [householdId, ruleId, v.name, scope.record, v.matched, v.modified],
      );
    }
  }
  return summary;
}

function filterChanges(c: Changes, keep: ReadonlySet<Attribute>): Changes {
  const out: Changes = {};
  if (keep.has("category") && c.categoryId !== undefined) out.categoryId = c.categoryId;
  if (keep.has("tags") && c.addTagIds) out.addTagIds = c.addTagIds;
  if (keep.has("merchant") && c.merchantId !== undefined) out.merchantId = c.merchantId;
  if (keep.has("payee") && c.payee !== undefined) out.payee = c.payee;
  if (keep.has("excluded") && c.excluded) out.excluded = true;
  if (keep.has("kind") && c.kind !== undefined) out.kind = c.kind;
  return out;
}

/**
 * Categorise everything that has no category yet (the "apply rules" button). Hand-set categories are
 * never touched. Returns how many transactions changed.
 */
export async function applyRulesToUncategorized(db: Queryable, householdId: string): Promise<number> {
  const s = await runRules(db, householdId, { uncategorizedOnly: true, record: "bulk" });
  return s.modified;
}

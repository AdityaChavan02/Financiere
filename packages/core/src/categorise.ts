/**
 * "What was this money for?" for one statement line, in the order of trust:
 *   1. what this household chose before for the same payee (learned)
 *   2. the household's own rules
 *   3. the built-in dictionary of Indian merchants, billers and statement words (dictionary)
 *   4. the household model, learned from its own categorised history, only when it is sure (model)
 *   5. the words the category tree itself lists, long ones only (keyword)
 * Money-direction always decides: an income category is never given to money going out, nor an expense category to
 * money coming in (transfers fit either way). Unsure means no answer: a wrong category costs more than a blank.
 */
import { CATEGORY_CATALOGUE, type CatalogueKind, type CatalogueNode } from "./categoryCatalogue.js";
import { findMerchant, findMerchantByHandle, type MerchantHit, normaliseText } from "./merchantDictionary.js";
import { describeNarration, type NarrationInfo } from "./payee.js";

/**
 * The keys one payee can be known by. A person paid over UPI, IMPS or NEFT is keyed "p-name"; the same name on a card line or a
 * plain line is "name". They are one payee, so a choice made under either holds for both.
 */
export function merchantKeyVariants(key: string): string[] {
  if (!key) return [];
  return key.startsWith("p-") ? [key, key.slice(2)] : [key, `p-${key}`];
}

/** Whether two merchant keys are the same payee. */
export const sameMerchant = (a: string, b: string): boolean => a !== "" && merchantKeyVariants(a).includes(b);

export type CategorySource = "learned" | "rule" | "dictionary" | "model" | "keyword" | "none";

export interface CategoriseContext {
  /** the household category id it chose for this payee key before */
  learned?: (merchantKey: string) => string | null | undefined;
  /** the household category id its rules give this line */
  rule?: (line: { narration: string; info: NarrationInfo; amountMinor: bigint }) => string | null | undefined;
  /** the kind of a household category, so a learned or rule answer can be checked against the money's direction */
  kindOf?: (categoryId: string) => CatalogueKind | undefined;
  /**
   * the household model's guess for a line it has not been told about (see householdModel.ts). Returns null unless the
   * model is sure; the category it names is checked against the money's direction like any other answer.
   */
  model?: (line: { narration: string; amountMinor: bigint; info: NarrationInfo }) => {
    categoryId: string;
    confidence: number;
  } | null;
}

export interface CategoriseResult {
  /** a built-in category name (dictionary, keyword) */
  categoryName: string | null;
  /** a household category id (learned, rule) */
  categoryId: string | null;
  source: CategorySource;
  confidence: number;
  /** one plain sentence for the person */
  why: string;
  info: NarrationInfo;
}

const BY_NAME = new Map<string, CatalogueNode[]>();
for (const n of CATEGORY_CATALOGUE) {
  const k = n.name.toLowerCase();
  BY_NAME.set(k, [...(BY_NAME.get(k) ?? []), n]);
}

/** The built-in category with this name, or undefined if there is none or the name is ambiguous. */
export function catalogueNodeByName(name: string): CatalogueNode | undefined {
  const found = BY_NAME.get(name.toLowerCase());
  return found?.length === 1 ? found[0] : undefined;
}

const kindFits = (kind: CatalogueKind, amount: bigint) =>
  kind === "transfer" || (amount > 0n ? kind === "income" : kind === "expense");

const title = (s: string) =>
  s.replace(/\b([a-z])([a-z']*)/g, (_, a: string, r: string) => a.toUpperCase() + r);

// The category tree's own search words, for lines the dictionary does not know. Long words only: short ones
// ("fd", "ac", "hp") are far too likely to be something else.
// "hotel" is left out: in India a hotel is as often a restaurant as a place to stay.
const NOT_A_KEYWORD = new Set(["hotel"]);
const KEYWORDS = CATEGORY_CATALOGUE.flatMap((node) =>
  node.words
    .filter((w) => w.length >= 5 && /^[a-z0-9 ]+$/.test(w) && !NOT_A_KEYWORD.has(w))
    .map((w) => ({ text: ` ${w} `, node, len: w.length })),
);

function fromKeywords(text: string, amount: bigint): CatalogueNode | null {
  const hay = ` ${text} `;
  let best: { node: CatalogueNode; score: number } | null = null;
  for (const k of KEYWORDS) {
    if (!hay.includes(k.text) || !kindFits(k.node.kind, amount)) continue;
    const score = k.len + k.node.depth * 10;
    if (!best || score > best.score) best = { node: k.node, score };
  }
  return best?.node ?? null;
}

/** What the payee's name and the whole line each match, most specific first. */
function candidates(info: NarrationInfo): MerchantHit[] {
  // a UPI handle that is the start of a brand's spelling ("zoma@ybl") names the brand when the words do not
  const inHandle = info.handle ? findMerchantByHandle(info.handle) : null;
  // a person's name is never a brand: "AMUL PRAJAPATI" paying from their own handle is a person, not Amul. What the
  // line says it is for ("RENT", "SALARY") still counts, because those are generic words, not brands.
  if (info.kind === "person") {
    const nameText = normaliseText(info.counterparty);
    const text = findMerchant(info.text);
    const remark = text && !nameText.includes(normaliseText(text.alias)) ? text : null;
    return [inHandle, remark].filter((h): h is MerchantHit => h !== null);
  }
  const inName = info.counterparty ? findMerchant(info.counterparty) : null;
  const inText = findMerchant(info.text);
  const all = [inName, inText, inHandle].filter((h): h is MerchantHit => h !== null);
  // brands before generic words; between two brands the longer spelling is the more specific one
  return [
    ...all.filter((h) => !h.entry.generic).sort((x, y) => y.alias.length - x.alias.length),
    ...all.filter((h) => h.entry.generic).sort((x, y) => y.alias.length - x.alias.length),
  ];
}

export function categoriseNarration(
  narration: string,
  amountMinor: bigint,
  ctx: CategoriseContext = {},
): CategoriseResult {
  const info = describeNarration(narration);
  const none = (why: string): CategoriseResult => ({
    categoryName: null,
    categoryId: null,
    source: "none",
    confidence: 0,
    why,
    info,
  });
  if (amountMinor === 0n) return none("A zero amount.");
  const who = info.counterparty || "this payee";
  const safe = (id: string | null | undefined): id is string => {
    if (!id) return false;
    const kind = ctx.kindOf?.(id);
    return kind === undefined ? true : kindFits(kind, amountMinor);
  };

  // 1 what the household chose before for this payee
  const learned = info.merchantKey ? merchantKeyVariants(info.merchantKey).map((k) => ctx.learned?.(k)).find(Boolean) : null;
  if (safe(learned))
    return {
      categoryName: null,
      categoryId: learned,
      source: "learned",
      confidence: 0.98,
      why: `You put ${who} here before.`,
      info,
    };

  // 2 the household's rules
  const ruled = ctx.rule?.({ narration, info, amountMinor });
  if (safe(ruled))
    return {
      categoryName: null,
      categoryId: ruled,
      source: "rule",
      confidence: 0.95,
      why: "One of your rules puts it here.",
      info,
    };

  // 3 the dictionary
  for (const hit of candidates(info)) {
    const target = amountMinor < 0n ? hit.entry.category : hit.entry.credit;
    const node = target ? catalogueNodeByName(target) : undefined;
    if (!target || !node || !kindFits(node.kind, amountMinor)) continue;
    const found: CategoriseResult = {
      categoryName: target,
      categoryId: null,
      source: "dictionary",
      confidence: hit.entry.generic ? 0.75 : 0.9,
      why: hit.entry.generic
        ? `The words "${hit.alias}" point to ${target}.`
        : `${title(hit.alias)} is usually ${target}.`,
      info,
    };
    // scored: a generic word ("fuel", "rent") is weaker than a household model that is sure; a brand is not
    if (hit.entry.generic && info.kind !== "person") {
      const m = ctx.model?.({ narration, amountMinor, info });
      if (m && safe(m.categoryId) && m.confidence > found.confidence)
        return {
          categoryName: null,
          categoryId: m.categoryId,
          source: "model",
          confidence: m.confidence,
          why: "Lines like this one went under this category before. It is a guess: check it.",
          info,
        };
    }
    return found;
  }

  // a person on the other end: the line cannot say what it was for
  if (info.kind === "person") return none(`A transfer with ${who}; the line does not say what it was for.`);

  // 4 what the household's own history says about words like these (a model, sure of itself or silent)
  const modelled = ctx.model?.({ narration, amountMinor, info });
  if (modelled && safe(modelled.categoryId))
    return {
      categoryName: null,
      categoryId: modelled.categoryId,
      source: "model",
      confidence: modelled.confidence,
      why: "Lines like this one went under this category before. It is a guess: check it.",
      info,
    };

  // 5 the tree's own words
  const node = fromKeywords(normaliseText(info.text).trim(), amountMinor);
  if (node)
    return {
      categoryName: node.name,
      categoryId: null,
      source: "keyword",
      confidence: 0.5,
      why: `The description mentions ${node.name.toLowerCase()}.`,
      info,
    };
  return none("Nothing in the line says what it was for.");
}

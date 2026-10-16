/**
 * Insurance policy schedules and certificates: insurer, number, who is covered, for how much, what the premium is and
 * how often, and when. The numbers on a policy are the ones a household will be reminded of for years, so each is read
 * against its own label, never guessed from position.
 */
import type { OcrDocument, OcrLine } from "./ocr.js";
import { findDates, findMoney, parseIndianWords, squash } from "./parse.js";
import type { Field, PolicyData, UnderstandOptions } from "./types.js";
import { UNCHECKED } from "./types.js";

const field = <T>(value: T, confidence: number, line: number | null): Field<T> => ({
  value,
  confidence,
  line,
});

function amountOn(lines: OcrLine[], i: number, ex: number): bigint | null {
  for (const j of [i, i + 1]) {
    const text = lines[j]?.text ?? "";
    const words = parseIndianWords(text, ex);
    const nums = findMoney(text, ex).filter((m) => m.minor > 0n);
    // the figure after the label is the one meant; a year or a policy number is not an amount
    const real = nums.filter((m) => !/^(19|20)\d{2}$/.test(m.raw.trim()));
    const pick = real[real.length - 1];
    if (words !== null && (!pick || words > pick.minor)) return words;
    if (pick) return pick.minor;
  }
  return null;
}

function nameAfter(text: string, label: RegExp): string | null {
  const m = new RegExp(
    `${label.source}\\s*[:\\-]?\\s*(?:(?:mr|mrs|ms|shri|smt|dr)\\.?\\s+)?([A-Za-z][A-Za-z .'-]{2,45})`,
    "i",
  ).exec(text);
  const v = m?.[m.length - 1]?.trim();
  return v && v.length >= 3 ? v.replace(/\s{2,}.*$/, "").trim() : null;
}

export function extractPolicy(doc: OcrDocument, o: UnderstandOptions): PolicyData {
  const ex = o.exponent ?? 2;
  const lines = doc.lines;
  const joined = lines.map((l) => squash(l.text)).join("\n");

  let insurer: Field<string> | null = null;
  for (let i = 0; i < Math.min(lines.length, 14); i++) {
    const t = (lines[i]?.text ?? "").trim();
    if (
      /\b(insurance|assurance|life corporation|lic of india|general insurance)\b/i.test(t) &&
      t.replace(/[^A-Za-z]/g, "").length >= 8 &&
      !/\b(policy|premium|sum)\b/i.test(t)
    ) {
      insurer = field(t.replace(/\s{2,}/g, " "), i < 4 ? 0.85 : 0.65, i);
      break;
    }
  }

  let policyNo: Field<string> | null = null;
  let holder: Field<string> | null = null;
  let nominee: Field<string> | null = null;
  let policyName: Field<string> | null = null;
  let coverMinor: Field<bigint> | null = null;
  let premiumMinor: Field<bigint> | null = null;
  let premiumStrength = 0;
  let frequency: PolicyData["frequency"] = null;
  let startsOn: Field<string> | null = null;
  let endsOn: Field<string> | null = null;
  let nextDueOn: Field<string> | null = null;

  lines.forEach((l, i) => {
    const t = l.text;
    const s = squash(t);

    if (!policyNo) {
      const m = /policy\s*(?:no|number|num|#)\.?\s*[:-]?\s*([A-Z0-9][A-Z0-9/-]{5,24})/i.exec(t);
      if (m && /\d/.test(m[1] as string)) policyNo = field((m[1] as string).toUpperCase(), 0.9, i);
    }
    if (!holder) {
      const n = nameAfter(
        t,
        /(?:policy ?holder(?:'s)? name|policy ?holder|proposer(?: name)?|life assured|name of (?:the )?insured|insured(?: name)?|insured person)/i,
      );
      if (n && !/\b(address|date|policy|sum|plan)\b/i.test(n)) holder = field(n, 0.75, i);
    }
    if (!nominee) {
      const n = nameAfter(t, /nominee(?: name)?/i);
      if (n && !/\b(name|details|relationship)\b/i.test(n)) nominee = field(n, 0.75, i);
    }
    if (!policyName) {
      const m =
        /\b(?:plan(?: name)?|product(?: name)?|policy name)\s*[:-]\s*([A-Za-z0-9][A-Za-z0-9 &+-]{3,50})/i.exec(
          t,
        );
      if (m) policyName = field((m[1] as string).trim(), 0.8, i);
    }

    if (
      /\b(sum assured|sum insured|cover amount|basic sum|coverage|life cover|health cover)\b/.test(s) &&
      !coverMinor
    ) {
      const v = amountOn(lines, i, ex);
      if (v !== null) coverMinor = field(v, 0.85, i);
    }

    if (
      /\bpremium\b/.test(s) &&
      !/\b(due date|next|frequency|mode|paying term|payment term|term)\b/.test(s)
    ) {
      const v = amountOn(lines, i, ex);
      if (v !== null) {
        // total or payable beats a part ("premium excluding GST"); later and stronger lines replace earlier ones
        const strength = /\b(total|payable|incl|including|gross)\b/.test(s)
          ? 3
          : /\b(annual|yearly|installment|instalment|modal)\b/.test(s)
            ? 2
            : /\b(excl|excluding|base|net of)\b/.test(s)
              ? 0
              : 1;
        if (strength >= premiumStrength) {
          premiumMinor = field(v, 0.6 + strength * 0.1, i);
          premiumStrength = strength;
        }
      }
    }

    if (!frequency && /\b(premium|frequency|mode|payment)\b/.test(s)) {
      const f =
        /\b(monthly)\b|\b(quarterly)\b|\b(half[- ]?yearly|semi[- ]?annual|six[- ]monthly)\b|\b(annual|yearly)\b|\b(single (premium|pay)|one[- ]time|lump ?sum)\b/.exec(
          s,
        );
      if (f) {
        const v = f[1] ? "monthly" : f[2] ? "quarterly" : f[3] ? "semiannual" : f[4] ? "annual" : "single";
        frequency = field(v as "monthly" | "quarterly" | "semiannual" | "annual" | "single", 0.8, i);
      }
    }

    const dates = findDates(t, o.today);
    if (
      !startsOn &&
      /\b(date of commencement|commencement date|risk commencement|policy (start|inception|issue|commencement)|start date|issued on|date of issue|inception)\b/.test(
        s,
      ) &&
      dates[0]
    )
      startsOn = field(dates[0].iso, 0.85, i);
    if (
      !endsOn &&
      /\b(maturity date|date of maturity|policy (end|expiry)|expiry date|valid (till|upto|up to|until)|policy term ends|risk (ends|expiry))\b/.test(
        s,
      ) &&
      dates[0]
    )
      endsOn = field(dates[0].iso, 0.85, i);
    if (!nextDueOn && /\b(next (premium )?due|premium due date|due date)\b/.test(s) && dates[0])
      nextDueOn = field(dates[0].iso, 0.85, i);
    // "Policy period: from 01/10/2026 to 30/09/2027"
    if (/\b(policy period|period of (insurance|cover)|cover period|period)\b/.test(s) && dates.length >= 2) {
      if (!startsOn) startsOn = field((dates[0] as { iso: string }).iso, 0.8, i);
      if (!endsOn) endsOn = field((dates[1] as { iso: string }).iso, 0.8, i);
    }
  });

  // what kind of cover
  let kind: PolicyData["kind"] = null;
  const KINDS: { k: "life" | "term" | "health" | "vehicle" | "home" | "travel"; re: RegExp }[] = [
    { k: "vehicle", re: /\b(motor|vehicle|two[- ]wheeler|private car|registration no|idv|own damage)\b/ },
    { k: "travel", re: /\b(travel insurance|overseas|trip|journey)\b/ },
    {
      k: "home",
      re: /\b(home insurance|householder|fire and (allied|special)|property insurance|building)\b/,
    },
    {
      k: "term",
      re: /\b(term (plan|insurance|life|assurance)|pure protection|iprotect|click ?2 ?protect|smart term)\b/,
    },
    {
      k: "health",
      re: /\b(health|mediclaim|hospitali[sz]ation|cashless|pre-?existing|family floater|critical illness)\b/,
    },
    {
      k: "life",
      re: /\b(life insurance|endowment|ulip|whole life|money back|annuity|pension|savings plan|guaranteed)\b/,
    },
  ];
  for (const c of KINDS) {
    if (c.re.test(joined)) {
      kind = field(c.k, 0.75, null);
      break;
    }
  }

  return {
    insurer,
    policyName,
    policyNo,
    holder,
    kind: kind ?? field("other" as const, 0.3, null),
    coverMinor,
    premiumMinor,
    frequency,
    startsOn,
    endsOn,
    nextDueOn,
    nominee,
    tally: UNCHECKED,
  };
}

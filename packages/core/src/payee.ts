import { findMerchant, handleIsBrand, normaliseText } from "./merchantDictionary.js";

/**
 * Turn a bank narration into the name a person would say: "UPI/DR/403812345678/ZOMATO LTD/HDFC/zomato@hdfc/Payment"
 * becomes "Zomato Ltd". Pure and deterministic; the original text is never thrown away (it stays in the memo).
 */

const RAIL_WORDS = new Set([
  "upi",
  "imps",
  "neft",
  "rtgs",
  "ach",
  "ecs",
  "nach",
  "pos",
  "atm",
  "pcd",
  "ecom",
  "eco",
  "mob",
  "ib",
  "bil",
  "dr",
  "cr",
  "debit",
  "credit",
  "txn",
  "transaction",
  "payment",
  "paid",
  "pay",
  "to",
  "from",
  "by",
  "transfer",
  "ref",
  "refno",
  "utr",
  "rrn",
  "vpa",
  "purchase",
  "withdrawal",
  "wdl",
  "cash",
  "chq",
  "cheque",
  "clg",
  "inb",
  "mmt",
  "bbps",
  "si",
  "mandate",
  "auto",
  "sweep",
  "int",
  "pd",
  "paytm",
  "phonepe",
  "gpay",
  "googlepay",
  "bhim",
  "amazonpay",
  "via",
  "app",
  "online",
  "order",
  "orderid",
  "id",
  "no",
  "number",
  "p2a",
  "p2m",
  "p2p",
  "p2b",
  "bpay",
  "billpay",
  "billdesk",
]);

const BANK_CODES = new Set([
  "hdfc",
  "icici",
  "sbin",
  "sbi",
  "axis",
  "utib",
  "yesb",
  "yes",
  "kkbk",
  "kotak",
  "pnb",
  "punb",
  "bob",
  "barb",
  "canara",
  "cnrb",
  "idfb",
  "idfc",
  "indb",
  "indusind",
  "ubin",
  "union",
  "boi",
  "bkid",
  "ibkl",
  "idbi",
  "fdrl",
  "federal",
  "rbl",
  "rblbank",
  "ratn",
  "sib",
  "sibl",
  "scb",
  "stanc",
  "citi",
  "hsbc",
  "hdfcbank",
  "icicibank",
  "okhdfcbank",
  "okicici",
  "oksbi",
  "okaxis",
  "ybl",
  "ibl",
  "axl",
  "paytm",
  "apl",
  "upi",
]);

/** Words that end a name when they appear after it ("ZOMATO LTD UPI HDFC"); ordinary words like "pay" do not. */
const TRAILING = new Set(["upi", "imps", "neft", "rtgs", "dr", "cr", "ref", "utr", "rrn", "vpa"]);

/** Words that follow a name in a statement line without being part of it ("SWIGGY-ORDER-1"). */
const GENERIC_TAIL = new Set([
  "order",
  "orders",
  "payment",
  "payments",
  "pay",
  "purchase",
  "txn",
  "transaction",
  "refund",
  "collect",
  "request",
  "bill",
  "mandate",
  "autopay",
  "transfer",
  "online",
  "recharge",
  "subscription",
  "debit",
  "credit",
  "wallet",
  "merchant",
]);

const DOMAIN_SUFFIX = /@[a-z0-9.-]+$/i;

function looksLikeReference(token: string): boolean {
  const t = token.trim();
  if (t.length === 0) return true;
  if (/^\d+$/.test(t)) return true;
  // mixed letters and digits with at least 5 digits is almost always a reference (HDFCN52026, 4038A1234)
  const digits = (t.match(/\d/g) ?? []).length;
  if (digits >= 4 && /[a-z]/i.test(t) && !/\s/.test(t)) return true;
  if (/^[a-z]?\d{6,}$/i.test(t)) return true;
  return false;
}

function isNoise(token: string): boolean {
  const t = token.trim().toLowerCase();
  if (t.length < 2) return true;
  if (looksLikeReference(t)) return true;
  if (RAIL_WORDS.has(t) || BANK_CODES.has(t)) return true;
  return false;
}

function tidy(s: string): string {
  const cleaned = s.replace(/\s+/g, " ").replace(/^[\s\-_/.,:*#]+|[\s\-_/.,:*#]+$/g, "");
  const letters = cleaned.replace(/[^a-z]/gi, "");
  const allCaps = letters.length > 0 && letters === letters.toUpperCase();
  const allLower = letters.length > 0 && letters === letters.toLowerCase();
  if (!allCaps && !allLower) return cleaned;
  return cleaned
    .toLowerCase()
    .replace(/\b([a-z])([a-z']*)/g, (_, a: string, rest: string) => a.toUpperCase() + rest)
    .replace(/\b(Ltd|Pvt|Llp|Inc|Co)\b/g, (m) => m)
    .replace(
      /\b(Upi|Atm|Gst|Emi|Sip|Lic|Hdfc|Icici|Sbi|Ibm|Tcs|Bsnl|Ola|Kfc|Sms|Nps|Ppf|Epf|Irctc|Ipo|Mrf|Mgl|Igl)\b/g,
      (m) => m.toUpperCase(),
    );
}

/** The name the older, rail-agnostic reading finds. Kept as the fallback behind `describeNarration`. */
function legacyName(raw: string): string {
  const original = raw.replace(/\s+/g, " ").trim();
  if (original === "") return "";

  // a lone VPA: "swiggy@ybl" -> swiggy
  const lone = /^([a-z0-9._-]+)@[a-z0-9.-]+$/i.exec(original);
  // (a handle that is really a whole narration, "UPI-SWIGGY-swiggy@ybl", goes through the splitting below)
  if (lone?.[1] && !looksLikeReference(lone[1]) && !/[/|:]|^(upi|imps|neft)-/i.test(lone[1]))
    return tidy(lone[1].replace(/[._-]+/g, " "));

  // split on the separators banks use
  const parts = original
    .split(/[/|:-]|\s{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  for (let pi = 0; pi < parts.length; pi++) {
    const part = parts[pi] as string;
    // "swiggy@ybl" inside a longer string: take the handle if it is a name
    const handle = DOMAIN_SUFFIX.test(part) ? part.replace(DOMAIN_SUFFIX, "") : part;
    const words = handle.split(/\s+/);
    // drop leading rail words ("UPI PAYMENT TO SWIGGY")
    let start = 0;
    while (start < words.length && isNoise(words[start] as string)) start++;
    const kept = words.slice(start).filter((w, i) => i === 0 || !looksLikeReference(w));
    // stop at a trailing rail/bank word
    const end = kept.findIndex(
      (w, i) => i > 0 && (BANK_CODES.has(w.toLowerCase()) || TRAILING.has(w.toLowerCase())),
    );
    let name = (end === -1 ? kept : kept.slice(0, end)).join(" ");
    if (name.length >= 2 && /[a-z]/i.test(name) && !isNoise(name)) {
      // a name written with hyphens ("GADGET-HUB-1"): carry on through plain words, stop at a handle,
      // a reference, a rail word or a generic tail such as "order"
      if (end === -1 && !DOMAIN_SUFFIX.test(part) && !/\s/.test(name)) {
        for (let k = pi + 1; k < parts.length && k <= pi + 3; k++) {
          const next = parts[k] as string;
          if (!/^[a-z][a-z .&']*$/i.test(next) || /@/.test(next)) break;
          if (isNoise(next) || GENERIC_TAIL.has(next.toLowerCase())) break;
          name = `${name} ${next}`;
        }
      }
      return tidy(/\s/.test(name) ? name : name.replace(/[._]+/g, " "));
    }
  }
  // nothing looked like a name: keep the readable parts (so "ATM-CASH WITHDRAWAL-SBIN0001234" stays meaningful)
  const readable = parts.filter((p) => !looksLikeReference(p)).join(" ");
  return tidy(readable || original) || original;
}

// ---------------------------------------------------------------------------------------------------------------
// describeNarration: what the line says, in the terms a household thinks in.

export type Rail =
  | "upi"
  | "imps"
  | "neft"
  | "rtgs"
  | "atm"
  | "pos"
  | "ecs"
  | "nach"
  | "cheque"
  | "card"
  | "ach"
  | "bbps"
  | "other";

export interface NarrationInfo {
  rail: Rail;
  /** from the words alone ("to", "from", "DR", "refund"); the amount's sign is what finally decides */
  direction: "debit" | "credit" | "unknown";
  /** the person or business as it reads best: "Zomato Ltd", "Rahul Sharma", "ATM Cash Withdrawal" ("" if the line names nobody) */
  counterparty: string;
  /** the same for every bank that writes this payee: "swiggy", "p-rahulsharma", "atm-cash" ("" if unknown) */
  merchantKey: string;
  kind: "merchant" | "person" | "bank" | "cash" | "unknown";
  /** lower-case words to look brands up in: references, card masks, handle domains and bare numbers removed */
  text: string;
  /** the payee handle the line carries ("zoma" from "zoma@ybl"), "" when there is none */
  handle: string;
  /** the payment app that handle belongs to ("PhonePe" for @ybl), "" when unknown */
  paymentApp: string;
}

/** The app a UPI handle belongs to, from its bank domain. Only the handles that are common enough to be sure of. */
const HANDLE_APPS: Record<string, string> = {
  ybl: "PhonePe",
  ibl: "PhonePe",
  axl: "PhonePe",
  paytm: "Paytm",
  pty: "Paytm",
  okaxis: "Google Pay",
  oksbi: "Google Pay",
  okhdfcbank: "Google Pay",
  okicici: "Google Pay",
  apl: "Amazon Pay",
  airtel: "Airtel Thanks",
  jio: "JioPay",
  fbl: "Freecharge",
};

/** The handle a line carries, as its local part and its domain. Hyphens end a handle, so a reference after it is not read. */
export function handleOf(raw: string): { handle: string; paymentApp: string } {
  const m = /\b([a-z0-9._]+)@([a-z]+)\b/i.exec(raw);
  if (!m) return { handle: "", paymentApp: "" };
  return { handle: (m[1] as string).toLowerCase(), paymentApp: HANDLE_APPS[(m[2] as string).toLowerCase()] ?? "" };
}

const RAIL_PATTERNS: [Rail, RegExp][] = [
  ["atm", /\b(ATM|NFS|ATW)\b|\bCASH\s*(WDL|WITHDRAWAL|WITHDRAWL|WD)\b/i],
  ["upi", /\bUPI(AR|AB)?\b|@[a-z][a-z0-9.-]+/i],
  ["imps", /\b(IMPS|MMT)\b/i],
  ["neft", /\bNEFT\b/i],
  ["rtgs", /\bRTGS\b/i],
  ["nach", /\bNACH\b/i],
  ["ach", /\bACH\b/i],
  ["ecs", /\bECS\b/i],
  ["bbps", /^BIL\b|\bBPAY\b|\bBBPS\b|\bBILLPAY\b|\bBILLDESK\b/i],
  ["pos", /\b(POS|PCD|ECOM|PUR)\b/i],
  ["cheque", /\b(CHQ|CHEQUE|CLG)\b/i],
  ["card", /\bCARD\b/i],
];

const CITIES = new Set(
  "bangalore bengaluru mumbai delhi pune chennai hyderabad kolkata ahmedabad jaipur lucknow surat kanpur nagpur indore thane bhopal visakhapatnam patna vadodara ghaziabad ludhiana agra nashik faridabad meerut rajkot varanasi srinagar aurangabad dhanbad amritsar allahabad prayagraj ranchi howrah coimbatore jabalpur gwalior vijayawada jodhpur madurai raipur kota chandigarh guwahati solapur hubli mysore mysuru bareilly moradabad gurgaon gurugram noida kochi cochin thiruvananthapuram trivandrum kozhikode calicut bhubaneswar dehradun goa panaji mangalore mangaluru belgaum udaipur ajmer jamshedpur siliguri jalandhar thrissur vasai kalyan pimpri chinchwad secunderabad".split(
    " ",
  ),
);
const COUNTRY = new Set(["in", "ind", "ins"]);
const LEGAL = new Set([
  "ltd",
  "limited",
  "pvt",
  "private",
  "llp",
  "inc",
  "corp",
  "corporation",
  "co",
  "company",
]);
const BUSINESS =
  /\b(ltd|limited|pvt|private|llp|inc|corp|corporation|company|co|enterprises?|traders?|trading|stores?|mart|services?|solutions|technologies|tech|industries|hospital|clinic|school|college|university|bank|finance|insurance|motors|foods?|restaurant|hotel|pharmacy|medical|agency|associates|infotech|systems|retail|supermarket|bazaar|bhandar|sons|brothers|bros|payroll|salary|society|association|trust|foundation|coffee|cafe|café|tea|kitchen|bakery|dairy|gas|petroleum|petrol|fuel|water|supply|board|power|electric|electricity|telecom|broadband|fibre|fiber|recharge|prepaid|postpaid|mobile|wireless|cable|jal|nigam|vidyut|parking|toll|tolls|fastag|rental|rent|pharma|labs|laboratory|diagnostics|fitness|gym|salon|spa|travel|tours|cabs|rides|delivery|express|logistics|courier|shipping|printers|printing|studio|studios|media|digital|online|shop|shoppe|market|marts|depot|outlet|centre|center|house|hub|world|plaza|complex|apartments|apartment|maintenance)\b/i;

/** Words that, as the whole name or its first word, mean the reading found nothing useful. */
const WEAK_FIRST = new Set([...GENERIC_TAIL, ...RAIL_WORDS, "ph", "wallet"]);

function titleCase(s: string): string {
  return s.replace(/\b([a-z])([a-z']*)/g, (_, a: string, rest: string) => a.toUpperCase() + rest);
}

function stripTrailingPlace(name: string): string {
  const words = name.split(" ");
  for (let i = 0; i < 2 && words.length > 1; i++) {
    const last = (words[words.length - 1] as string).toLowerCase();
    const two = words.length > 2 ? `${words[words.length - 2]} ${last}`.toLowerCase() : "";
    if (two === "navi mumbai" || two === "new delhi" || two === "greater noida") words.splice(-2);
    else if (CITIES.has(last) || COUNTRY.has(last)) words.pop();
    else break;
  }
  return words.join(" ");
}

function directionOf(t: string): NarrationInfo["direction"] {
  const credit =
    /\b(CR|CREDIT|CREDITED|FROM|REFUND|REVERSAL|REV|RECEIVED|CASHBACK)\b|BY TRANSFER|\bACH[ -]?C\b|\bINT\.?\s?PD\b|INTEREST (PAID|CREDIT)|\bDEP(OSIT)?\b/i.test(
      t,
    );
  const debit =
    /\b(DR|DEBIT|DEBITED|TO|PAID|WDL|WITHDRAWAL|PURCHASE|POS)\b|TO TRANSFER|\bACH[ -]?D\b|PAYMENT TO/i.test(
      t,
    );
  if (credit && !debit) return "credit";
  if (debit && !credit) return "debit";
  return "unknown";
}

function keyOf(name: string): string {
  return normaliseText(name)
    .trim()
    .split(" ")
    .filter((w) => w !== "" && !LEGAL.has(w))
    .join("");
}

/**
 * Read a bank, UPI or card line. Each rail writes the payee in a different place ("UPI/DR/ref/ZOMATO/BANK/handle",
 * "NEFT-ref-ACME PAYROLL-SALARY", "POS 4375XXXXXX1234 AMAZON PAY INDIA", "BIL/BPAY/BESCOM", "ATM-CASH WDL-PUNE");
 * the reading strips what is not the payee (references, handles, card masks, the rail's own words, a trailing
 * city) and gives a name, and a key, that are the same for the same payee whichever bank wrote the line.
 */
export function describeNarration(raw: string): NarrationInfo {
  const original = raw.replace(/\s+/g, " ").trim();
  const empty: NarrationInfo = {
    rail: "other",
    direction: "unknown",
    counterparty: "",
    merchantKey: "",
    kind: "unknown",
    text: "",
    handle: "",
    paymentApp: "",
  };
  if (original === "") return empty;

  const rail = RAIL_PATTERNS.find(([, re]) => re.test(original))?.[0] ?? "other";
  const direction = directionOf(original);
  // what to look brands up in: no card masks, no VPA domains, no bare numbers
  const searchable = original
    .replace(/\b\d{4,6}[Xx*]{2,}\d{2,4}\b|\bX{4,}\d{4}\b/g, " ")
    .replace(/@[a-z][a-z0-9]*(?:\.[a-z0-9]+)*/gi, " ")
    .split(/[^A-Za-z0-9&]+/)
    .filter((w) => w !== "" && !/^\d+$/.test(w))
    .join(" ");
  const text = normaliseText(searchable).trim();
  const { handle, paymentApp } = handleOf(original);
  const done = (counterparty: string, kind: NarrationInfo["kind"], key: string): NarrationInfo => ({
    rail,
    direction,
    counterparty,
    merchantKey: key,
    kind,
    text,
    handle,
    paymentApp,
  });

  // lines that name no payee at all
  if (/^PAYMENT FROM (PH|PHONEPE|PAYTM|GPAY|GOOGLE PAY|BHIM|AMAZON PAY|MOBIKWIK)\b/i.test(original))
    return { ...done("", "unknown", ""), rail: "upi", direction: "credit" };
  if (rail === "atm" && !/\b(CHARGES?|CHGS?|FEES?)\b/i.test(original))
    return done("ATM Cash Withdrawal", "cash", "atm-cash");
  if (/\bINT\.?\s?PD\b|INTEREST (PAID|CREDIT|CREDITED)|CREDIT INTEREST|\bSB INT\b|\bINT CR\b/i.test(original))
    return { ...done("Bank Interest", "bank", "bank-interest"), direction: "credit" };
  if (/^(I|C|S)?GST\b/i.test(original)) return done("GST", "bank", "gst");

  // the payee: the older reading, kept only when it found a real name, else the brand the line names
  let name = legacyName(original);
  const weak =
    name === "" || name.length <= 2 || WEAK_FIRST.has((name.split(" ")[0] as string).toLowerCase());
  const anyHit = findMerchant(searchable);
  const anyBrand = anyHit && !anyHit.entry.generic ? anyHit : null;
  if (weak && anyBrand) name = titleCase(anyBrand.alias);
  else if (weak) name = "";
  if (name && (rail === "pos" || rail === "card" || rail === "other")) name = stripTrailingPlace(name);
  if (!name) return done("", "unknown", anyBrand?.entry.key ?? "");

  // the key comes from the payee's own name, never from a remark word such as "salary" or "rent"
  const hit = findMerchant(name);
  const brand = hit && !hit.entry.generic ? hit : null;
  // a person whose name starts with a brand word ("AMUL PRAJAPATI" paying from amulp@ybl) is a person: the handle is
  // their own spelling of their name, not the brand's
  const personNamedLikeBrand =
    brand !== null &&
    handle !== "" &&
    name.split(" ").length >= 2 &&
    !BUSINESS.test(name) &&
    !handleIsBrand(handle, brand.entry);
  if (brand && !personNamedLikeBrand) return done(name, "merchant", brand.entry.key);
  const person =
    ["upi", "imps", "neft", "rtgs"].includes(rail) &&
    !BUSINESS.test(name) &&
    /^[A-Za-z][A-Za-z.' ]*$/.test(name) &&
    name.split(" ").length <= 4 &&
    (!hit || personNamedLikeBrand);
  if (person) return done(name, "person", `p-${keyOf(name)}`);
  return done(name, "unknown", keyOf(name));
}

/** The person-friendly name of whoever was paid or paid you. Returns the input trimmed when nothing better is found. */
export function cleanPayee(raw: string): string {
  const original = raw.replace(/\s+/g, " ").trim();
  if (original === "") return "";
  return describeNarration(original).counterparty || legacyName(original) || original;
}

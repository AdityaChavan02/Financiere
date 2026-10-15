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
    .replace(/\b(Upi|Atm|Gst|Emi|Sip|Lic|Hdfc|Icici|Sbi|Ibm|Tcs|Bsnl|Ola|Kfc)\b/g, (m) => m.toUpperCase());
}

/** The person-friendly name of whoever was paid or paid you. Returns the input trimmed when nothing better is found. */
export function cleanPayee(raw: string): string {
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

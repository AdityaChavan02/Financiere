import { minorToInputText, parseAmountText } from "@/lib/money";

export interface Prepayment {
  on: string;
  amountMinor: string;
  effect: "shorter-term" | "lower-payment";
}

const LINE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\S+)(?:\s+(lower|shorter))?$/i;

/**
 * Extra payments typed one per line as "DD/MM/YYYY amount", optionally followed by "lower" when the payment should fall
 * instead of the loan ending sooner. Returns the list the API stores, or the line that could not be read.
 */
export function parsePrepayments(text: string, currency: string): { list: Prepayment[] } | { error: string } {
  const list: Prepayment[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = LINE.exec(line);
    if (!m) return { error: `Extra payment "${line}": write it like 15/03/2027 200000` };
    const [, d, mo, y, amountText, how] = m as unknown as [string, string, string, string, string, string | undefined];
    const day = Number(d);
    const month = Number(mo);
    const probe = new Date(Date.UTC(Number(y), month - 1, day));
    if (month < 1 || month > 12 || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day)
      return { error: `Extra payment "${line}": that date does not exist` };
    const amount = parseAmountText(amountText, currency);
    if (amount === null || amount <= 0n) return { error: `Extra payment "${line}": enter an amount like 200000` };
    list.push({
      on: `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      amountMinor: amount.toString(),
      effect: how?.toLowerCase() === "lower" ? "lower-payment" : "shorter-term",
    });
  }
  return { list };
}

/** The same list back as text for the form. */
export function prepaymentsToText(list: readonly Prepayment[] | undefined, currency: string): string {
  return (list ?? [])
    .map((p) => {
      const [y, m, d] = p.on.split("-");
      return `${d}/${m}/${y} ${minorToInputText(BigInt(p.amountMinor), currency)}${p.effect === "lower-payment" ? " lower" : ""}`;
    })
    .join("\n");
}

/**
 * What Warren says aloud when a reply comes with cards waiting for a tap ("Record 450 rupees spent at Coffee House.
 * Accept?"). Built here from the card's own fields, so the spoken amount is the amount on the card.
 *
 * Rules: the amount is spoken only in a currency we know (the card's account); a payee that carries a run of digits
 * (it could be an account or card number) is left out, and the server drops any sentence with masked or long numbers
 * anyway; anything that is not understood becomes a plain "check the card" line. Only English is spoken for now: a
 * Hindi sentence needs a native speaker's review first, and the text is always on screen.
 */
export interface SpokenProposal {
  action: string;
  input: Record<string, unknown>;
}

const CURRENCY_WORD: Record<string, string> = { INR: "rupees", USD: "dollars", EUR: "euros", GBP: "pounds" };

/** "450", or "450.50", from an amount in minor units; null when it is not a whole number of paise or cents. */
export function spokenNumber(minor: unknown): string | null {
  const text = typeof minor === "number" ? String(minor) : typeof minor === "string" ? minor.trim() : "";
  if (!/^-?\d{1,15}$/.test(text)) return null;
  const n = BigInt(text);
  const abs = n < 0n ? -n : n;
  const whole = abs / 100n;
  const part = abs % 100n;
  return part === 0n ? `${whole}` : `${whole}.${String(part).padStart(2, "0")}`;
}

/** "450 rupees", or null when the currency is not one we can name. */
export function spokenAmount(minor: unknown, currency: string | null): string | null {
  const number = spokenNumber(minor);
  const word = currency ? CURRENCY_WORD[currency.toUpperCase()] : undefined;
  return number && word ? `${number} ${word}` : null;
}

/** A payee name fit to be read out: plain, short, and nothing that looks like an account or card number. */
export function spokenPayee(payee: unknown): string | null {
  if (typeof payee !== "string") return null;
  const clean = payee
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean || /\d{4,}/.test(clean) || /x{2,}|\*{2,}/i.test(clean)) return null;
  return clean.length > 40 ? `${clean.slice(0, 40).trim()}` : clean;
}

/** One sentence for one card, or null when nothing useful can be said about it. */
export function confirmationFor(p: SpokenProposal, currency: string | null): string | null {
  if (p.action !== "transaction.create") return null;
  const amount = spokenAmount(p.input.amountMinor, currency);
  if (!amount) return null;
  const out = String(p.input.amountMinor).trim().startsWith("-");
  const payee = spokenPayee(p.input.payee);
  if (out) return payee ? `Record ${amount} spent at ${payee}. Accept?` : `Record ${amount} spent. Accept?`;
  return payee ? `Record ${amount} received from ${payee}. Accept?` : `Record ${amount} received. Accept?`;
}

/**
 * The words to add after a reply when cards are waiting: the card's own sentence when there is just one and it can be
 * said, otherwise a plain pointer to the cards. Empty when nothing is waiting.
 */
export function spokenConfirmation(
  proposals: SpokenProposal[],
  currencyOf: (p: SpokenProposal) => string | null,
): string {
  if (proposals.length === 0) return "";
  if (proposals.length === 1) {
    const only = proposals[0] as SpokenProposal;
    return (
      confirmationFor(only, currencyOf(only)) ??
      "I have prepared a change. Check the card and accept it if it is right."
    );
  }
  return `I have prepared ${proposals.length} changes. Check the cards and accept the ones that are right.`;
}

/**
 * Text helpers shared by the rules engine and the importers. The rules themselves are the condition tree in
 * ruleEngine.ts; there is one way a rule is stored and run.
 */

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

/** The words of a text: letters and digits, split at everything else ("upi-swiggy-swiggy@ybl" -> upi swiggy swiggy ybl). */
export function wordsOf(text: string): string[] {
  return normalizeText(text)
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "");
}

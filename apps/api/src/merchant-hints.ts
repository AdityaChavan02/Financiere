import { createHmac } from "node:crypto";

/** Canonical form for user-approved exact-match learning; deliberately does not perform fuzzy guesses. */
export function normalizeMerchant(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en-IN")
    .replace(/\b[0-9]{6,}\b/g, " ")
    .replace(/@[a-z0-9._-]+\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export function merchantFingerprint(value: string, secret: string): string | null {
  const normalized = normalizeMerchant(value);
  if (normalized.length < 3) return null;
  return createHmac("sha256", secret || "local-financiere-category-hints")
    .update(normalized)
    .digest("hex");
}

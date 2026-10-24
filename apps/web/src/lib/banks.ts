/**
 * The mark shown in front of a bank's name, only so the person can tell at a glance which bank an account is with.
 * The files in public/banks come from an MIT-licensed collection; the marks themselves remain trademarks of the
 * banks. See docs/third-party/BANK-LOGOS.md before changing how or where they are used.
 *
 * Order matters: the first match wins, so the names that contain another bank's name come first.
 */
const LOGOS: readonly { file: string; match: RegExp }[] = [
  { file: "sbi", match: /\bstate bank of india\b|\bsbi\b/ },
  { file: "cbi", match: /\bcentral bank of india\b/ },
  { file: "ubi", match: /\bunion bank\b/ },
  { file: "boi", match: /^bank of india\b|\bboi\b/ },
  { file: "hdfc", match: /\bhdfc\b/ },
  { file: "icici", match: /\bicici\b/ },
  { file: "axis", match: /\baxis\b/ },
  { file: "kotak", match: /\bkotak\b/ },
  { file: "bob", match: /\bbank of baroda\b|\bbob\b/ },
  { file: "pnb", match: /\bpunjab national\b|\bpnb\b/ },
  { file: "canara", match: /\bcanara\b/ },
  { file: "iob", match: /\bindian overseas\b|\biob\b/ },
  { file: "indian", match: /\bindian bank\b/ },
  { file: "indus", match: /\bindusind\b/ },
  { file: "idfc", match: /\bidfc\b/ },
  { file: "yes", match: /\byes bank\b/ },
  { file: "federal", match: /\bfederal bank\b/ },
  { file: "ausfb", match: /\bau small finance\b|\bau bank\b/ },
  { file: "idbi", match: /\bidbi\b/ },
  { file: "uco", match: /\buco\b/ },
  { file: "bom", match: /\bbank of maharashtra\b/ },
  { file: "psb", match: /\bpunjab (&|and) sind\b/ },
  { file: "rbl", match: /\brbl\b/ },
  { file: "bandhan", match: /\bbandhan\b/ },
];

/** The logo file for a bank or institution name as a person typed it ("hdfc savings", "State Bank of India"), or null. */
export function bankLogo(name: string): string | null {
  const text = name.toLowerCase().replace(/\s+/g, " ").trim();
  const hit = LOGOS.find((l) => l.match.test(text));
  return hit ? `/banks/${hit.file}.svg` : null;
}

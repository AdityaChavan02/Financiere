/**
 * From the words an OCR engine read to a document that knows what it is and what it says: classify, extract with the
 * reader for that kind, check that the figures add up, and say plainly what is uncertain.
 */
import { parsePdfStatementText } from "../formats.js";
import { extractBill } from "./bill.js";
import { classify } from "./classify.js";
import { extractLease } from "./lease.js";
import type { OcrDocument } from "./ocr.js";
import { extractPayslip } from "./payslip.js";
import { extractPolicy } from "./policy.js";
import { extractReceipt } from "./receipt.js";
import type { DocKind, Extracted, Field, UnderstandOptions, Understood } from "./types.js";
import { UNCHECKED } from "./types.js";

/** Below this, a field is shown as a guess rather than a reading. */
export const LOW_CONFIDENCE = 0.6;

export function extractAs(
  kind: DocKind,
  doc: OcrDocument,
  o: UnderstandOptions,
  currency = "INR",
): Extracted {
  switch (kind) {
    case "receipt":
    case "invoice":
      return { kind, data: extractReceipt(doc, o) };
    case "bill":
      return { kind, data: extractBill(doc, o) };
    case "policy":
      return { kind, data: extractPolicy(doc, o) };
    case "lease":
      return { kind, data: extractLease(doc, o) };
    case "payslip":
      return { kind, data: extractPayslip(doc, o) };
    case "statement": {
      const staged = parsePdfStatementText(doc.text, { currency });
      return { kind, data: { rowCount: staged.transactions.length, text: doc.text, tally: UNCHECKED } };
    }
    default:
      // identity documents are never read for numbers: they are only filed
      return { kind, data: null };
  }
}

const fields = (e: Extracted): [string, Field<unknown> | null][] => {
  if (!e.data) return [];
  return Object.entries(e.data).filter(
    ([, v]) => v === null || (typeof v === "object" && v !== null && "confidence" in v),
  ) as [string, Field<unknown> | null][];
};

/** Classify and extract. `forceKind` is the person's correction when the guess was wrong. */
export function understandDocument(
  doc: OcrDocument,
  o: UnderstandOptions,
  forceKind?: DocKind,
  currency = "INR",
): Understood {
  const classification = classify(doc, o.today);
  const kind = forceKind ?? classification.kind;
  const extracted = extractAs(kind, doc, o, currency);
  const warnings: string[] = [];

  if (doc.lines.length === 0) warnings.push("No text was found. Try a clearer, better lit photo.");
  else if (doc.avgConfidence > 0 && doc.avgConfidence < 0.75)
    warnings.push("The text was hard to read. Check every figure before saving.");
  if (!forceKind && classification.confidence < 0.55 && kind !== "other")
    warnings.push(`This looks most like a ${kind}, but not clearly. Check the type above.`);

  if (extracted.data && "tally" in extracted.data && extracted.data.tally.status === "mismatch")
    warnings.push(extracted.data.tally.message);
  const low = fields(extracted)
    .filter(([, f]) => f !== null && f.confidence < LOW_CONFIDENCE)
    .map(([k]) => k);
  if (low.length > 0) warnings.push(`Less sure about: ${low.join(", ")}.`);
  if (extracted.kind === "statement" && extracted.data.rowCount === 0)
    warnings.push(
      "No statement rows were found. A photo of a statement is hard to read; a PDF or CSV from your bank is more reliable.",
    );
  if (extracted.kind === "identity")
    warnings.push(
      "This looks like an identity document. Its numbers are not read or stored; it can only be filed in Documents.",
    );

  return { classification, extracted, warnings, doc };
}

import { describe, expect, it } from "vitest";
import { classify } from "./classify.js";
import { OTHER_DOCS } from "./fixtures.other.js";
import { RECEIPTS } from "./fixtures.receipts.js";
import { assembleLines, documentFromText, type OcrFragment } from "./ocr.js";
import { understandDocument } from "./understand.js";

const TODAY = "2026-10-16";
const o = { today: TODAY };

describe("which kind of document is it", () => {
  const all = [
    ...RECEIPTS.map((r) => ({ id: r.id, kind: r.kind, text: r.text })),
    ...OTHER_DOCS.map((d) => ({ id: d.id, kind: d.kind, text: d.text })),
  ];
  let right = 0;
  for (const s of all) {
    it(`${s.id} is a ${s.kind}`, () => {
      const c = classify(documentFromText(s.text), TODAY);
      // an electronics invoice reads as an invoice or a receipt: both are one purchase to record
      const ok =
        c.kind === s.kind ||
        (s.kind === "receipt" && c.kind === "invoice") ||
        (s.kind === "invoice" && c.kind === "receipt");
      if (ok) right++;
      expect(c.kind, `${s.id}: ${c.reasons.join("; ")}`).toBe(ok ? c.kind : s.kind);
    });
  }
  it("gets nearly all of the sample set right, and says why", () => {
    expect(right / all.length).toBeGreaterThanOrEqual(0.9);
    const c = classify(documentFromText(OTHER_DOCS[0]?.text ?? ""), TODAY);
    expect(c.reasons.length).toBeGreaterThan(0);
    expect(c.confidence).toBeGreaterThan(0.5);
  });
});

describe("what each kind of document says", () => {
  let fields = 0;
  let right = 0;
  const check = (id: string, name: string, got: unknown, want: unknown) => {
    fields++;
    if (got === want) right++;
    expect(got, `${id}: ${name}`).toBe(want);
  };
  const n = (v: bigint | undefined | null) => (v === undefined || v === null ? -1 : Number(v));

  for (const s of OTHER_DOCS) {
    if (!["bill", "policy", "lease", "payslip"].includes(s.kind)) continue;
    it(s.id, () => {
      const u = understandDocument(documentFromText(s.text), o);
      expect(u.classification.kind).toBe(s.kind);
      const e = s.expected;
      const d = u.extracted.data as unknown as Record<string, { value: unknown } | null | { status: string }>;
      const v = (k: string) => (d[k] as { value: unknown } | null)?.value;
      for (const [k, want] of Object.entries(e)) {
        if (k === "amountMinor") check(s.id, k, n(v("amountDue") as bigint), want);
        else if (k === "minimumDue") check(s.id, k, n(v("minimumDue") as bigint), want);
        else if (k === "tally") check(s.id, k, (d.tally as { status: string }).status, want);
        else if (/Minor$/.test(k)) check(s.id, k, n(v(k) as bigint), want);
        else check(s.id, k, v(k), want);
      }
    });
  }

  it("scores every labelled field and reports it", () => {
    expect(fields).toBeGreaterThan(35);
    expect(right / fields).toBeGreaterThanOrEqual(0.85);
  });
});

describe("the whole path", () => {
  it("a statement is recognised and its rows counted, for the importer to read", () => {
    const s = OTHER_DOCS.find((d) => d.id === "bank-statement");
    const u = understandDocument(documentFromText(s?.text ?? ""), o);
    expect(u.classification.kind).toBe("statement");
    expect(u.extracted.kind === "statement" && u.extracted.data.rowCount).toBeGreaterThanOrEqual(5);
  });

  it("an identity document is never read for numbers", () => {
    const s = OTHER_DOCS.find((d) => d.id === "aadhaar-card");
    const u = understandDocument(documentFromText(s?.text ?? ""), o);
    expect(u.classification.kind).toBe("identity");
    expect(u.extracted.data).toBeNull();
    expect(u.warnings.join(" ")).toMatch(/identity/i);
  });

  it("a person's correction of the type re-reads the same page as that type", () => {
    const s = RECEIPTS.find((r) => r.id === "electronics-invoice");
    const u = understandDocument(documentFromText(s?.text ?? ""), o, "bill");
    expect(u.extracted.kind).toBe("bill");
  });

  it("empty and unreadable pages say so instead of inventing figures", () => {
    const u = understandDocument(documentFromText(""), o);
    expect(u.classification.kind).toBe("other");
    expect(u.warnings.join(" ")).toMatch(/No text/);
  });

  it("pieces of text with positions become rows read left to right", () => {
    // a receipt row: name on the left, amount on the right, slightly different heights as in a real photo
    const frag = (text: string, x: number, y: number): OcrFragment => ({
      text,
      box: { x, y, w: text.length * 10, h: 20 },
      confidence: 0.9,
    });
    const doc = assembleLines(
      [
        frag("55.00", 300, 103),
        frag("Butter Naan", 20, 100),
        frag("Total", 20, 140),
        frag("55.00", 300, 138),
        frag("SHOP", 100, 10),
      ],
      400,
      200,
    );
    expect(doc.lines.map((l) => l.text)).toEqual(["SHOP", "Butter Naan 55.00", "Total 55.00"]);
    expect(doc.lines[1]?.cells).toEqual(["Butter Naan", "55.00"]);
  });

  it("low OCR confidence is called out", () => {
    const frags: OcrFragment[] = [
      { text: "CAFE", box: { x: 0, y: 0, w: 40, h: 20 }, confidence: 0.4 },
      { text: "Total 100.00", box: { x: 0, y: 30, w: 100, h: 20 }, confidence: 0.5 },
    ];
    const u = understandDocument(assembleLines(frags, 200, 100), o);
    expect(u.warnings.join(" ")).toMatch(/hard to read/);
  });
});

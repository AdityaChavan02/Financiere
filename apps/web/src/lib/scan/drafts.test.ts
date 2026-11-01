import { documentFromText, understandDocument } from "@financer/core";
import { describe, expect, it } from "vitest";
// the same labelled documents the reader is scored on, so a scan and its record are tested end to end
import { OTHER_DOCS } from "../../../../../packages/core/src/documents/fixtures.other";
import { RECEIPTS } from "../../../../../packages/core/src/documents/fixtures.receipts";
import { buildDraft, nextDueFrom, type Suggest } from "./drafts";

const ctx = { currency: "INR", today: "2026-10-16", userName: "Aarav Rao" };
const draftOf = (text: string, s: Suggest | null = null) => {
  const u = understandDocument(documentFromText(text), { today: ctx.today });
  return buildDraft(u, s, ctx);
};
const sample = (list: { id: string; text: string }[], id: string) =>
  list.find((x) => x.id === id)?.text ?? "";

const noSuggest: Suggest = {
  accounts: [{ id: "acc1", name: "HDFC", kind: "bank", last4: "6900", score: 5, reason: "ends in 6900" }],
  category: { id: "cat1", name: "Eating out", source: "learned" },
  matches: [],
  series: [],
  policy: null,
  cleanPayee: "",
};

describe("from a document to the record it becomes", () => {
  it("a receipt becomes a payment with the account and category the books suggest, and the items in its notes", () => {
    const d = draftOf(sample(RECEIPTS, "restaurant-gst-exclusive"), noSuggest);
    expect(d).toMatchObject({
      type: "payment",
      direction: "out",
      payee: "HOTEL SAGAR RATNA",
      date: "2026-10-12",
      accountId: "acc1",
      categoryId: "cat1",
      mode: "create",
      state: "posted",
    });
    expect(d?.type === "payment" && d.amountMinor).toBe(77700n);
    expect(d?.type === "payment" && d.notes).toContain("Paneer Tikka");
    expect(d?.type === "payment" && d.notes).toContain("Tax");
  });

  it("a receipt for a payment already in the books attaches to it instead of counting it twice", () => {
    const existing = {
      id: "t1",
      postedOn: "2026-10-12",
      payee: "UPI-HOTEL SAGAR",
      amountMinor: "-77700",
      accountId: "acc1",
      accountName: "HDFC",
      state: "posted",
      strong: true,
      reason: "same amount, same day, same payee",
      hasAttachment: false,
    };
    const d = draftOf(sample(RECEIPTS, "restaurant-gst-exclusive"), { ...noSuggest, matches: [existing] });
    expect(d?.type === "payment" && d.mode).toBe("attach");
    expect(d?.type === "payment" && d.existing?.id).toBe("t1");
  });

  it("an unpaid bill becomes a bill with its due date, monthly for utilities", () => {
    const d = draftOf(sample(OTHER_DOCS, "electricity-bill"));
    expect(d).toMatchObject({ type: "bill", dueOn: "2026-10-28", repeat: "monthly" });
    expect(d?.type === "bill" && d.amountMinor).toBe(184750n);
  });

  it("a bill already tracked is not added again", () => {
    const d = draftOf(sample(OTHER_DOCS, "airtel-postpaid"), {
      ...noSuggest,
      series: [{ id: "s1", name: "Airtel postpaid", amountMinor: "49900", kind: "bill" }],
    });
    expect(d?.type === "bill" && d.existing?.id).toBe("s1");
    expect(d?.type === "bill" && d.updateAmount).toBe(true);
  });

  it("a policy becomes a policy, and says when its next premium falls due", () => {
    const d = draftOf(sample(OTHER_DOCS, "health-policy"));
    expect(d).toMatchObject({
      type: "policy",
      policyNo: "P/700011/01/2027/003412",
      kind: "health",
      frequency: "annual",
      startsOn: "2026-11-05",
    });
    expect(d?.type === "policy" && d.premiumMinor).toBe(2475600n);
    expect(d?.type === "policy" && d.nextDueOn).toBe("2026-11-05");
  });

  it("a rent agreement becomes a rental with its rent, deposit and dates; the user is the tenant", () => {
    const d = draftOf(sample(OTHER_DOCS, "rent-agreement"));
    expect(d).toMatchObject({
      type: "rental",
      side: "pay",
      dueDay: "5",
      makeBill: true,
      startsOn: "2026-11-01",
    });
    expect(d?.type === "rental" && d.rentMinor).toBe(3200000n);
    expect(d?.type === "rental" && d.depositMinor).toBe(9600000n);
    expect(d?.type === "rental" && d.counterparty).toContain("Suresh");
  });

  it("a pay slip becomes income of the net pay, dated the month end, with the breakdown in its notes", () => {
    const d = draftOf(sample(OTHER_DOCS, "payslip-tallies"));
    expect(d).toMatchObject({
      type: "payment",
      direction: "in",
      date: "2026-09-30",
      payee: "Infosys Technologies Pvt Ltd",
    });
    expect(d?.type === "payment" && d.amountMinor).toBe(11650000n);
    expect(d?.type === "payment" && d.notes).toContain("Provident Fund");
  });

  it("a statement becomes rows for the importer, and an identity document is only filed", () => {
    const s = draftOf(sample(OTHER_DOCS, "bank-statement"));
    expect(s?.type === "statement" && s.rows.length).toBeGreaterThanOrEqual(5);
    expect(draftOf(sample(OTHER_DOCS, "aadhaar-card"))).toMatchObject({ type: "file", docType: "identity" });
  });

  it("works out the next premium date from the start date and how often it is paid", () => {
    expect(nextDueFrom("2025-12-01", "annual", "2026-10-16")).toBe("2026-12-01");
    expect(nextDueFrom("2026-01-15", "monthly", "2026-10-16")).toBe("2026-11-15");
    expect(nextDueFrom("2026-01-10", "quarterly", "2026-10-16")).toBe("2027-01-10");
    expect(nextDueFrom("2026-11-05", "annual", "2026-10-16")).toBe("2026-11-05");
  });
});

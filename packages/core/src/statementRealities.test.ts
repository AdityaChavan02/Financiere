import { describe, expect, it } from "vitest";
import {
  chooseRefund,
  judgeDuplicate,
  matchPending,
  mentionsReturn,
  payeeSimilarity,
  payeeTokens,
  type RefundCandidate,
  scoreRefund,
} from "./statementRealities.js";

const orig = (over: Partial<RefundCandidate> = {}): RefundCandidate => ({
  id: "o1",
  text: "UPI-AMAZON PAY-amazon@apl-ORDER 4521",
  date: "2026-09-10",
  amountMinor: 129900n,
  remainingMinor: 129900n,
  ...over,
});

describe("payee words", () => {
  it("keeps who it was, drops how the money moved and reference numbers", () => {
    expect(payeeTokens("UPI-SWIGGY-swiggy@ybl-UPI 4098123456")).toEqual(["swiggy"]);
    expect(payeeTokens("REFUND AMAZON PAY INDIA PVT LTD")).toEqual(["amazon"]);
  });
  it("is how much of the shorter side the other shares", () => {
    expect(payeeSimilarity("UPI-SWIGGY-ORDER", "SWIGGY BANGALORE")).toBeGreaterThan(0.4);
    expect(payeeSimilarity("SWIGGY", "ZOMATO")).toBe(0);
    expect(payeeSimilarity("", "SWIGGY")).toBe(0);
  });
  it("recognises the words of a return", () => {
    expect(mentionsReturn("REV-UPI-AMAZON")).toBe(true);
    expect(mentionsReturn("CASHBACK CREDIT")).toBe(true);
    expect(mentionsReturn("SALARY OCT")).toBe(false);
  });
});

describe("refund matching", () => {
  const refund = { text: "REFUND AMAZON PAY", date: "2026-09-14", amountMinor: 129900n };

  it("matches a refund to the purchase it undoes: same amount, same payee, a few days later", () => {
    const m = scoreRefund(refund, orig(), 60);
    expect(m?.id).toBe("o1");
    expect(m?.amountMinor).toBe(129900n);
    expect(m?.reason).toMatch(/same amount/);
  });

  it("one signal alone is a coincidence: a salary of the same amount is not a refund", () => {
    expect(
      scoreRefund({ text: "SALARY OCT", date: "2026-09-14", amountMinor: 129900n }, orig(), 60),
    ).toBeNull();
    expect(
      scoreRefund({ text: "NEFT FROM RAVI", date: "2026-09-14", amountMinor: 50000n }, orig(), 60),
    ).toBeNull();
  });

  it("a part refund offsets part of the purchase; a larger credit cannot be its refund", () => {
    const part = scoreRefund({ ...refund, amountMinor: 40000n }, orig(), 60);
    expect(part?.amountMinor).toBe(40000n);
    expect(scoreRefund({ ...refund, amountMinor: 200000n }, orig(), 60)).toBeNull();
  });

  it("only looks back, never forward, and not past the window", () => {
    expect(scoreRefund(refund, orig({ date: "2026-09-20" }), 60)).toBeNull();
    expect(scoreRefund(refund, orig({ date: "2026-05-01" }), 60)).toBeNull();
  });

  it("room already used by another refund is not offered twice", () => {
    expect(scoreRefund(refund, orig({ remainingMinor: 30000n }), 60)).toBeNull();
  });

  it("a UPI reversal the next day matches by amount and the word alone when the payee is absent", () => {
    const m = scoreRefund(
      { text: "REV-UPI-4098123456", date: "2026-09-11", amountMinor: 129900n },
      orig({ text: "UPI-GADGET HUB-1" }),
      60,
    );
    expect(m).not.toBeNull();
  });

  it("picks the better of two candidates, and refuses to guess between equals", () => {
    const a = orig({ id: "a", text: "AMAZON PAY", date: "2026-09-10" });
    const b = orig({ id: "b", text: "FLIPKART", date: "2026-09-10" });
    expect(chooseRefund(refund, [a, b], 60)?.id).toBe("a");
    const twin = orig({ id: "twin", text: "AMAZON PAY", date: "2026-09-10" });
    expect(chooseRefund(refund, [a, twin], 60)).toBeNull();
  });
});

describe("the same row twice", () => {
  const a = { text: "UPI-SWIGGY-ORDER-1", date: "2026-10-03", amountMinor: -45000n };
  it("same amount, close date, same payee is strong", () => {
    const v = judgeDuplicate(a, { text: "SWIGGY ORDER", date: "2026-10-03", amountMinor: -45000n }, 1);
    expect(v?.strong).toBe(true);
  });
  it("same amount and date with a different description is possible, not strong", () => {
    const v = judgeDuplicate(a, { text: "Dinner", date: "2026-10-04", amountMinor: -45000n }, 1);
    expect(v).not.toBeNull();
    expect(v?.strong).toBe(false);
  });
  it("different amount or too far apart is plainly different", () => {
    expect(judgeDuplicate(a, { ...a, amountMinor: -45100n }, 1)).toBeNull();
    expect(judgeDuplicate(a, { ...a, date: "2026-10-09" }, 1)).toBeNull();
  });
});

describe("pending until it posts", () => {
  const pending = [
    { id: "p1", text: "SWIGGY", date: "2026-10-02", amountMinor: -45000n },
    { id: "p2", text: "ZOMATO", date: "2026-10-02", amountMinor: -45000n },
  ];
  it("the posted row claims the pending one with the same payee, within the window", () => {
    const m = matchPending({ text: "UPI-ZOMATO-123", date: "2026-10-04", amountMinor: -45000n }, pending, 4);
    expect(m?.id).toBe("p2");
  });
  it("nothing matches a different amount or a date beyond the window", () => {
    expect(matchPending({ text: "SWIGGY", date: "2026-10-04", amountMinor: -46000n }, pending, 4)).toBeNull();
    expect(matchPending({ text: "SWIGGY", date: "2026-10-20", amountMinor: -45000n }, pending, 4)).toBeNull();
  });
});

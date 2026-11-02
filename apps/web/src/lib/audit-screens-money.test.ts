import { formatMoney, money, parseMinor } from "@financer/core";
import { describe, expect, it } from "vitest";
import { describeInput } from "./voice";
import { fmt, fmtCompact, minorToInputText, parseAmountText } from "./money";

/**
 * Audit of the money the screens print and read back (web side). The independent reference is packages/core's own
 * formatter and reader, which take the currency's real number of decimals from ISO 4217 (JPY 0, INR 2, OMR 3 ...).
 * Each figure a screen shows for one amount must be the same figure everywhere; a proven defect is `it.fails` and asserts
 * the CORRECT behaviour.
 */

// minor-unit text a person types, and a currency whose decimals differ from the 2 the web helpers assume
const CURRENCIES = ["INR", "USD", "JPY", "KWD", "BHD", "OMR", "JOD", "TND", "VND", "CLP", "ISK", "UGX"];

describe("INR and 2-decimal money: the helpers agree with each other", () => {
  it("minor units survive a trip through the input box for rupees, dollars, yen and dinars", () => {
    for (const [cur, minor] of [
      ["INR", 123456789n],
      ["INR", 1n],
      ["USD", 99n],
      ["JPY", 5000n],
      ["KWD", 12345n],
      ["BHD", 1n],
    ] as const) {
      const text = minorToInputText(minor, cur);
      expect(parseAmountText(text, cur)).toBe(minor);
    }
  });

  it("the input box shows rupees with Indian grouping the same way the rest of the app does", () => {
    expect(fmt("100000000", "INR")).toBe("₹10,00,000.00");
    expect(minorToInputText(100000000n, "INR")).toBe("1000000.00");
  });

  it("the compact label for a rupee amount keeps its digits (2 lakh is 2L, not 20L)", () => {
    expect(fmtCompact(20000000n, "INR")).toMatch(/2(\.0)?L$/);
  });

  it("random rupee amounts round-trip through formatMoney and the reader, without losing a paisa", () => {
    let seed = 20261102;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };
    for (let i = 0; i < 300; i++) {
      const minor = BigInt(next()) * BigInt(next() % 100000) + BigInt(next() % 100);
      const shown = formatMoney(money(minor, "INR"), { signDisplay: "never" });
      expect(parseMinor(shown, "INR")).toBe(minor);
    }
  });
});

describe("currencies with other decimal places", () => {
  // F-W5: packages/core EXPONENTS say OMR, JOD, TND have 3 decimals and VND, CLP, ISK, UGX have none. minorToInputText
  // hard-codes 0 for JPY/KRW and 3 for KWD/BHD only, so every other currency is taken as 2 decimals. The box then shows
  // 12.345 OMR as 123.45 and 500000 VND as 5000.00, and the next blur stores the wrong figure.
  it("F-W5 (fixed): the amount box shows the same figure that is stored, for every currency", () => {
    for (const cur of CURRENCIES) {
      const sample = cur === "INR" || cur === "USD" ? 123456n : 12345n;
      const shown = minorToInputText(sample, cur);
      const back = parseMinor(shown, cur);
      expect(back, `${cur}: ${sample} shown as ${shown}`).toBe(sample);
    }
  });

  it("F-W5 (fixed): 12.345 Omani rial is shown as 12.345 in the amount box", () => {
    expect(minorToInputText(12345n, "OMR")).toBe("12.345");
  });

  it("F-W5 (fixed): 500000 Vietnamese dong is shown as 500000 in the amount box", () => {
    expect(minorToInputText(500000n, "VND")).toBe("500000");
  });

  // F-W6: the compact axis label (fmtCompact) divides by 100 for every currency that is not JPY or KRW, so the label
  // for an amount is 10 or 100 times too small beside the tooltip (fmt, which uses the right decimals).
  it("F-W6 (fixed): the chart axis label for 12.345 Omani rial reads about 12, as the tooltip does", () => {
    const axis = fmtCompact(12345n, "OMR").replace(/\D/g, "");
    const tooltip = fmt(12345n, "OMR").replace(/\D/g, "");
    expect(tooltip.startsWith("12")).toBe(true);
    expect(axis).toBe("12");
  });

  it("F-W6 (fixed): the chart axis label for 500000 dong reads about 500K, as the tooltip does", () => {
    const axis = fmtCompact(500000n, "VND").replace(/\D/g, "");
    expect(axis).toBe("500");
  });

  it("the axis and tooltip agree for yen, which fmtCompact handles", () => {
    expect(fmtCompact(500000n, "JPY").replace(/\D/g, "")).toBe("500");
    expect(fmt(500000n, "JPY").replace(/\D/g, "")).toBe("500000");
  });
});

describe("the confirm card for a payment", () => {
  // F-W7: describeInput prints every *Minor field as rupees (a hard-coded rupee sign and two decimals). A payment in a
  // dollar account is therefore confirmed as "₹100.00" and a yen payment as "₹..." at 100x. The card needs the currency
  // of the amount it shows.
  it.fails("F-W7: a payment in dollars is confirmed in dollars, not rupees", () => {
    const rows = describeInput({ amountMinor: "10000", currency: "USD" });
    const amount = rows.find((r) => r.label.toLowerCase().includes("amount"))?.value ?? "";
    expect(amount).not.toContain("₹");
  });

  it("a rupee payment is confirmed in rupees", () => {
    const rows = describeInput({ amountMinor: "10000" });
    expect(rows.find((r) => r.value.includes("100.00"))?.value).toContain("₹100.00");
  });
});

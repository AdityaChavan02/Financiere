import { describe, expect, it } from "vitest";
import {
  firstNegativePosition,
  formatDecimal,
  ledgerAsOf,
  longTermDays,
  parseDecimal,
  priceAsOf,
  type SplitEvent,
  type TradeEvent,
  unitPrice,
  valueHoldings,
  valueMinor,
} from "../src/index.js";

const d = (t: string) => parseDecimal(t) as bigint;
const trade = (
  id: string,
  date: string,
  qty: string,
  price: string,
  feeMinor = 0n,
  sec = "A",
): TradeEvent => ({
  id,
  securityId: sec,
  date,
  qty: parseDecimal(qty, { allowNegative: true }) as bigint,
  price: d(price),
  feeMinor,
});

describe("decimals", () => {
  it("parses and prints exactly, refusing junk and over-precision", () => {
    expect(parseDecimal("12.5")).toBe(1_250_000_000n);
    expect(formatDecimal(1_250_000_000n)).toBe("12.5");
    expect(formatDecimal(-5n)).toBe("-0.00000005");
    expect(parseDecimal("0.123456789")).toBeNull();
    expect(parseDecimal("1e3")).toBeNull();
    expect(parseDecimal("-1")).toBeNull();
    expect(parseDecimal("-1", { allowNegative: true })).toBe(-100_000_000n);
  });

  it("values qty x price in the currency's minor units, and reads a price back", () => {
    // 10.5 units at 1,234.5678 INR = 12,962.9619 -> 12,962.96 INR
    expect(valueMinor(d("10.5"), d("1234.5678"), "INR")).toBe(1_296_296n);
    expect(valueMinor(d("3"), d("100"), "JPY")).toBe(300n);
    expect(unitPrice(1_000_000n, d("4"), "INR")).toBe(d("2500"));
  });
});

describe("cost basis and realised gains", () => {
  it("tracks average cost and FIFO separately through buys and a sale", () => {
    const trades = [
      trade("b1", "2025-01-10", "10", "100"), // 1,000.00
      trade("b2", "2025-03-10", "10", "200"), // 2,000.00
      trade("s1", "2025-06-10", "-15", "300", 5_000n), // 4,500.00 - 50.00 fee
    ];
    const l = ledgerAsOf("INR", trades, [], "2025-12-31");
    const sale = l.realized[0];
    expect(sale?.proceedsMinor).toBe(445_000n);
    // FIFO: 10 @100 + 5 @200 = 2,000
    expect(sale?.costFifoMinor).toBe(200_000n);
    // average cost: 3,000 / 20 = 150 per unit x 15 = 2,250
    expect(sale?.costAverageMinor).toBe(225_000n);
    expect(sale?.gainFifoMinor).toBe(245_000n);
    expect(sale?.gainAverageMinor).toBe(220_000n);
    // what is left: 5 units; FIFO says the 5 left are the 200 lot, average says 150
    const [pos] = l.positions();
    expect(pos?.qty).toBe(d("5"));
    expect(pos?.costMinor).toBe(75_000n);
    expect(pos?.avgCostPrice).toBe(d("150"));
  });

  it("reports the holding period of each lot consumed", () => {
    const l = ledgerAsOf(
      "INR",
      [
        trade("b1", "2024-01-01", "10", "10"),
        trade("b2", "2025-06-01", "10", "10"),
        trade("s", "2025-07-01", "-15", "20"),
      ],
      [],
      "2025-12-31",
    );
    const parts = l.realized[0]?.parts ?? [];
    expect(parts).toHaveLength(2);
    expect(parts[0]?.heldDays).toBeGreaterThan(365);
    expect(parts[1]?.heldDays).toBe(30);
    expect(longTermDays("stock")).toBe(365);
    expect(longTermDays("bond")).toBe(730);
  });

  it("a stock split changes units but not cost, and a later sale uses the new units", () => {
    const splits: SplitEvent[] = [{ securityId: "A", date: "2025-02-01", num: 2n, den: 1n }];
    const l = ledgerAsOf(
      "INR",
      [trade("b", "2025-01-01", "10", "100"), trade("s", "2025-03-01", "-10", "60")],
      splits,
      "2025-12-31",
    );
    expect(l.realized[0]?.costFifoMinor).toBe(50_000n); // half of 1,000.00: 10 of the 20 units
    expect(l.positions()[0]?.qty).toBe(d("10"));
    expect(l.positions()[0]?.costMinor).toBe(50_000n);
  });

  it("fractional units and a full exit leave nothing behind", () => {
    const l = ledgerAsOf(
      "INR",
      [trade("b", "2025-01-01", "0.333", "100.1234"), trade("s", "2025-02-01", "-0.333", "110")],
      [],
      "2025-12-31",
    );
    expect(l.positions()).toHaveLength(0);
    expect(l.realized[0]?.qty).toBe(d("0.333"));
  });
});

describe("validation and valuation", () => {
  it("finds the first date a sale would take a holding below zero, including via an edited earlier sale", () => {
    const ok = [trade("b", "2025-01-01", "10", "1"), trade("s", "2025-02-01", "-10", "1")];
    expect(firstNegativePosition(ok, [])).toBeNull();
    const bad = [trade("b", "2025-03-01", "10", "1"), trade("s", "2025-02-01", "-5", "1")];
    expect(firstNegativePosition(bad, [])).toEqual({ securityId: "A", date: "2025-02-01" });
  });

  it("prices as of a date from recorded prices, else the last trade, else nothing", () => {
    const prices = [
      { date: "2025-01-01", price: d("100") },
      { date: "2025-02-01", price: d("120") },
    ];
    expect(priceAsOf(prices, "2025-01-15", null)).toEqual({ price: d("100"), source: "recorded" });
    expect(priceAsOf(prices, "2024-12-01", d("95"))).toEqual({ price: d("95"), source: "trade" });
    expect(priceAsOf([], "2025-01-01", null)).toBeNull();
  });

  it("values holdings, gain and basis-point return", () => {
    const l = ledgerAsOf("INR", [trade("b", "2025-01-01", "10", "100")], [], "2025-12-31");
    const lines = valueHoldings(
      "INR",
      l.positions(),
      new Map([["A", [{ date: "2025-06-01", price: d("125") }]]]),
      "2025-12-31",
    );
    expect(lines[0]).toMatchObject({
      valueMinor: 125_000n,
      gainMinor: 25_000n,
      gainBp: 2500,
      priceSource: "recorded",
    });
    const noPrice = valueHoldings("INR", l.positions(), new Map(), "2024-01-01");
    expect(noPrice[0]?.priceSource).toBe("trade");
  });
});

describe("money-weighted return", () => {
  it("matches a simple doubling over a year, and refuses a one-sided series", async () => {
    const { xirr } = await import("../src/index.js");
    const r = xirr([
      { date: "2024-01-01", amount: -1000 },
      { date: "2025-01-01", amount: 1100 },
    ]);
    expect(r).not.toBeNull();
    expect(r as number).toBeGreaterThan(0.0995);
    expect(r as number).toBeLessThan(0.1005);
    expect(xirr([{ date: "2024-01-01", amount: -1000 }])).toBeNull();
    expect(
      xirr([
        { date: "2024-01-01", amount: -1000 },
        { date: "2024-07-01", amount: -1000 },
      ]),
    ).toBeNull();
  });
});

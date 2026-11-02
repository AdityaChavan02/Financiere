/**
 * Audit of the business books: invoice paise, GST summary, outstanding, ageing, financial-year and leap-day boundaries.
 * Expected figures are worked by hand in the comments. `it.fails` marks a proven defect (asserts the correct behaviour).
 * Run with its own database, e.g. DATABASE_URL=postgres://financer:dev-only-password@127.0.0.1:55433/fin_audit_tax
 */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let biz = "";
let bank = "";
let gstPayable = "";
const acc: Record<string, string> = {};

beforeAll(async () => {
  ({ app, close } = await freshApp());
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Audit",
    name: "CA",
    email: "ca@example.com",
    password: "correct-horse-battery",
  });
  biz = c.json<{ id: string }>(
    await c.req("POST", "/api/businesses", { name: "Audit Traders", booksStart: "2026-04-01", gstin: "27ABCDE1234F1Z5" }),
  ).id;
  const accounts = c.json<{ accounts: { id: string; code: string }[] }>(
    await c.req("GET", `/api/businesses/${biz}/accounts`),
  );
  for (const a of accounts.accounts) acc[a.code] = a.id;
  bank = acc["1010"] as string;
  gstPayable = acc["2100"] as string;
});
afterAll(async () => close());

const B = () => `/api/businesses/${biz}`;
async function party(name: string, kind: "customer" | "supplier" = "customer") {
  return c.json<{ id: string }>(await c.req("POST", `${B()}/parties`, { name, kind })).id;
}
const ln = (q: string, price: string, rate: number, description = "Item") => ({
  description,
  quantityMilli: q,
  unitPriceMinor: price,
  taxRateBp: rate,
});
async function invoice(partyId: string, issueOn: string, dueOn: string, lines: ReturnType<typeof ln>[], extra = {}) {
  const r = await c.req("POST", `${B()}/invoices`, { kind: "sale", partyId, issueOn, dueOn, lines, ...extra });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ invoiceId: string; number: string }>(r).invoiceId;
}
async function pay(invoiceId: string, paidOn: string, amount: bigint) {
  return c.req("POST", `${B()}/invoices/${invoiceId}/payments`, {
    paidOn,
    amountMinor: amount.toString(),
    accountId: bank,
  });
}
interface Pl {
  totalIncomeMinor: string;
}
interface Gst {
  outputTaxMinor: string;
  inputTaxMinor: string;
  output: { rateBp: number; taxableMinor: string; taxMinor: string }[];
}
const pl = async (from: string, to: string) =>
  c.json<Pl>(await c.req("GET", `${B()}/reports/profit-loss?from=${from}&to=${to}`));
const gst = async (from: string, to: string) =>
  c.json<Gst>(await c.req("GET", `${B()}/reports/gst?from=${from}&to=${to}`));

let first = "";
let firstCustomer = "";
describe("invoice paise, hand-worked", () => {
  it("L1 1.500 x 333.33 @18% = 500.00 + 90.00; L2 0.333 x 100.00 @5% = 33.30 + 1.67; L3 1.000 x 10.05 @18% = 10.05 + 1.81", async () => {
    firstCustomer = await party("Paise Customer");
    first = await invoice(firstCustomer, "2026-04-10", "2026-05-10", [
      ln("1500", "33333", 1800),
      ln("333", "10000", 500),
      ln("1000", "1005", 1800),
    ]);
    const inv = c.json<{
      invoice: { subtotalMinor: string; taxMinor: string; totalMinor: string };
      lines: { amountMinor: string; taxMinor: string }[];
    }>(await c.req("GET", `${B()}/invoices/${first}`));
    // subtotal 50,000 + 3,330 + 1,005 = 54,335 ; tax 9,000 + 167 + 181 = 9,348 ; total 63,683
    expect(inv.lines.map((l) => [l.amountMinor, l.taxMinor])).toEqual([
      ["50000", "9000"],
      ["3330", "167"],
      ["1005", "181"],
    ]);
    expect(inv.invoice.subtotalMinor).toBe("54335");
    expect(inv.invoice.taxMinor).toBe("9348");
    expect(inv.invoice.totalMinor).toBe("63683");
  });

  it("posts receivable = sales + GST, and the GST summary groups by rate: 5% (3,330 -> 167), 18% (51,005 -> 9,181)", async () => {
    const tb = c.json<{ lines: { code: string; debitMinor: string; creditMinor: string }[]; balanced: boolean }>(
      await c.req("GET", `${B()}/reports/trial-balance?asOf=2026-04-30`),
    );
    const by = (code: string) => tb.lines.find((l) => l.code === code);
    expect(by("1100")?.debitMinor).toBe("63683");
    expect(by("4000")?.creditMinor).toBe("54335");
    expect(by("2100")?.creditMinor).toBe("9348");
    expect(tb.balanced).toBe(true);
    const g = await gst("2026-04-01", "2026-04-30");
    expect(g.output.map((r) => [r.rateBp, r.taxableMinor, r.taxMinor])).toEqual([
      [500, "3330", "167"],
      [1800, "51005", "9181"],
    ]);
    // independent: 51,005 x 18% = 9,180.9 -> 9,181 (per-rate tax equals the sum of line tax here)
    expect(g.outputTaxMinor).toBe("9348");
  });

  it("PROBE", async () => {
    const r = await c.req("POST", `${B()}/invoices`, {
      kind: "sale", partyId: firstCustomer, issueOn: "2026-04-11", dueOn: "2026-04-11", lines: [ln("0", "1000", 1800)],
    });
    console.log("PROBE zero-qty status", r.statusCode, r.body);
  });

  it("refuses a zero total", async () => {
    const r = await c.req("POST", `${B()}/invoices`, {
      kind: "sale",
      partyId: firstCustomer,
      issueOn: "2026-04-11",
      dueOn: "2026-04-11",
      lines: [ln("1000", "0", 1800)],
    });
    expect(r.statusCode).toBe(400);
  });

  // A zero or negative quantity is a typing mistake the person should be told about (400). computeInvoice throws a RangeError
  // that no handler turns into a message, so the person gets a 500 "internal error".
  it.fails("F-T7 a zero quantity is answered with a clear 400, not a server error", async () => {
    const r = await c.req("POST", `${B()}/invoices`, {
      kind: "sale",
      partyId: firstCustomer,
      issueOn: "2026-04-11",
      dueOn: "2026-04-11",
      lines: [ln("0", "1000", 1800)],
    });
    expect(r.statusCode).toBe(400);
  });
});

describe("payments, outstanding = total - payments", () => {
  it("part payments add up; over-payment by one paisa is refused; exact settlement closes the invoice", async () => {
    expect((await pay(first, "2026-04-20", 20_000n)).statusCode).toBe(201);
    expect((await pay(first, "2026-04-21", 30_000n)).statusCode).toBe(201);
    // outstanding 63,683 - 50,000 = 13,683 ; one paisa more is refused
    expect((await pay(first, "2026-04-22", 13_684n)).statusCode).toBe(400);
    const ov = c.json<{ receivableMinor: string }>(await c.req("GET", `${B()}/overview`));
    expect(ov.receivableMinor).toBe("13683");
    const parties = c.json<{ parties: { id: string; outstandingMinor: string }[] }>(await c.req("GET", `${B()}/parties`));
    expect(parties.parties.find((p) => p.id === firstCustomer)?.outstandingMinor).toBe("13683");
    const ag = c.json<{ rows: { partyId: string; totalMinor: string }[] }>(
      await c.req("GET", `${B()}/reports/receivables?asOf=2026-06-30`),
    );
    expect(ag.rows.find((r) => r.partyId === firstCustomer)?.totalMinor).toBe("13683");
    expect((await pay(first, "2026-04-23", 13_683n)).statusCode).toBe(201);
    const inv = c.json<{ invoice: { totalMinor: string; paidMinor: string }; payments: { amountMinor: string }[] }>(
      await c.req("GET", `${B()}/invoices/${first}`),
    );
    expect(inv.payments.reduce((s, p) => s + BigInt(p.amountMinor), 0n)).toBe(BigInt(inv.invoice.paidMinor));
    expect(inv.invoice.paidMinor).toBe(inv.invoice.totalMinor);
    const open = c.json<{ invoices: { id: string }[] }>(await c.req("GET", `${B()}/invoices?open=1`));
    expect(open.invoices.map((i) => i.id)).not.toContain(first);
  });

  it("removing a payment restores the outstanding exactly and the bank ledger", async () => {
    const inv = c.json<{ payments: { id: string; amountMinor: string }[] }>(await c.req("GET", `${B()}/invoices/${first}`));
    const p30 = inv.payments.find((p) => p.amountMinor === "30000");
    expect((await c.req("DELETE", `${B()}/payments/${p30?.id}`)).statusCode).toBe(200);
    const ov = c.json<{ receivableMinor: string }>(await c.req("GET", `${B()}/overview`));
    expect(ov.receivableMinor).toBe("30000");
    const led = c.json<{ closingMinor: string }>(
      await c.req("GET", `${B()}/reports/ledger?accountId=${bank}&from=2026-04-01&to=2099-12-31`),
    );
    expect(led.closingMinor).toBe("33683"); // 20,000 + 13,683 received, 30,000 reversed (the reversal is dated today)
    // settle again so later tests start from a closed invoice
    expect((await pay(first, "2026-04-24", 30_000n)).statusCode).toBe(201);
  });

  it("voids by reversal: receivable, sales and GST payable return to nil; a paid invoice cannot be voided; a void one takes no payment", async () => {
    const cust = await party("Void Customer");
    const id = await invoice(cust, "2026-04-15", "2026-05-15", [ln("1000", "100000", 1800)]);
    expect((await c.req("POST", `${B()}/invoices/${id}/void`, { date: "2026-04-16" })).statusCode).toBe(200);
    expect((await pay(id, "2026-04-17", 1n)).statusCode).toBe(409);
    const ledger = c.json<{ openingMinor: string; closingMinor: string }>(
      await c.req("GET", `${B()}/reports/ledger?accountId=${gstPayable}&from=2026-04-15&to=2026-04-16`),
    );
    expect(ledger.closingMinor).toBe(ledger.openingMinor); // the voided invoice's 180.00 came in and went out again
    expect(ledger.openingMinor).toBe("9348"); // what the first invoice had already put there
    expect((await c.req("POST", `${B()}/invoices/${first}/void`, { date: "2026-04-30" })).statusCode).toBe(409);
  });
});

describe("financial-year and leap-day boundaries", () => {
  it("31/03 belongs to FY 2026-27, 01/04 to FY 2027-28, 29/02/2028 exists; the two years add up to the whole", async () => {
    const cust = await party("Boundary Customer");
    await invoice(cust, "2027-03-31", "2027-04-30", [ln("1000", "100000", 1800)]);
    await invoice(cust, "2027-04-01", "2027-04-30", [ln("1000", "200000", 1800)]);
    await invoice(cust, "2028-02-29", "2028-03-30", [ln("1000", "300000", 1200)]);
    expect((await pl("2027-03-31", "2027-03-31")).totalIncomeMinor).toBe("100000");
    expect((await pl("2027-04-01", "2027-04-01")).totalIncomeMinor).toBe("200000");
    expect((await pl("2028-02-29", "2028-02-29")).totalIncomeMinor).toBe("300000");
    expect((await pl("2028-03-01", "2028-03-01")).totalIncomeMinor).toBe("0");
    const fy1 = await pl("2026-04-01", "2027-03-31");
    const fy2 = await pl("2027-04-01", "2028-03-31");
    const both = await pl("2026-04-01", "2028-03-31");
    expect(BigInt(fy1.totalIncomeMinor) + BigInt(fy2.totalIncomeMinor)).toBe(BigInt(both.totalIncomeMinor));
    const g1 = await gst("2026-04-01", "2027-03-31");
    const g2 = await gst("2027-04-01", "2028-03-31");
    const gAll = await gst("2026-04-01", "2028-03-31");
    expect(BigInt(g1.outputTaxMinor) + BigInt(g2.outputTaxMinor)).toBe(BigInt(gAll.outputTaxMinor));
    // 31/03/2027 invoice: 18% of 1,000.00 = 180.00 sits in FY 2026-27; 01/04/2027: 360.00 in FY 2027-28
    expect((await gst("2027-03-31", "2027-03-31")).outputTaxMinor).toBe("18000");
    expect((await gst("2027-04-01", "2027-04-01")).outputTaxMinor).toBe("36000");
    expect((await gst("2028-02-29", "2028-02-29")).outputTaxMinor).toBe("36000"); // 12% of 3,000.00
  });
});

describe("ageing buckets (days past the due date), as of 30/09/2026", () => {
  const cases: [string, string, "currentMinor" | "days1to30Minor" | "days31to60Minor" | "over60Minor"][] = [
    ["not yet due (due 01/10)", "2026-10-01", "currentMinor"],
    ["due today (30/09)", "2026-09-30", "currentMinor"],
    ["1 day late... 30 days late (due 31/08)", "2026-08-31", "days1to30Minor"],
    ["31 days late (due 30/08)", "2026-08-30", "days31to60Minor"],
    ["60 days late (due 01/08)", "2026-08-01", "days31to60Minor"],
    ["61 days late (due 31/07)", "2026-07-31", "over60Minor"],
  ];
  it("each invoice lands in exactly one bucket, at the boundaries", async () => {
    const ids: Record<string, string> = {};
    for (const [name, due] of cases) {
      const p = await party(`Age ${due}`);
      ids[name] = p;
      await invoice(p, "2026-07-01", due, [ln("1000", "1000", 0)]);
    }
    const ag = c.json<{
      rows: (Record<"currentMinor" | "days1to30Minor" | "days31to60Minor" | "over60Minor" | "totalMinor", string> & { partyId: string })[];
    }>(await c.req("GET", `${B()}/reports/receivables?asOf=2026-09-30`));
    for (const [name, , bucket] of cases) {
      const row = ag.rows.find((r) => r.partyId === ids[name]);
      expect(row?.[bucket], name).toBe("1000");
      expect(row?.totalMinor, name).toBe("1000");
    }
  });
});

describe("as-of reports must not use payments made after the as-of date", () => {
  // Rule: a receivables ageing "as of" a date lists what was unpaid on that date (accrual books; payments dated after it
  // do not yet exist). Invoice 5,000.00 due 31/05; paid in full on 15/07. As of 15/06 it was 15 days overdue and unpaid.
  it.fails("F-T5 ageing as of 15/06/2026 still lists an invoice that was only paid on 15/07/2026", async () => {
    const p = await party("Late Payer");
    const id = await invoice(p, "2026-05-01", "2026-05-31", [ln("1000", "5000", 0)]);
    expect((await pay(id, "2026-07-15", 5000n)).statusCode).toBe(201);
    const ag = c.json<{ rows: { partyId: string; days1to30Minor: string; totalMinor: string }[] }>(
      await c.req("GET", `${B()}/reports/receivables?asOf=2026-06-15`),
    );
    const row = ag.rows.find((r) => r.partyId === p);
    expect(row?.totalMinor).toBe("5000");
    expect(row?.days1to30Minor).toBe("5000");
  });
});

describe("GST summary agrees with the ledger's GST accounts", () => {
  // Invariant: for a period, output GST in the GST summary = credits less debits on "GST payable (output)" in the ledger.
  // Invoice 01/08/2026 (GST 180.00) voided on 10/09/2026. The ledger shows +180.00 in August and -180.00 in September; the
  // summary leaves the invoice out of both months, so it disagrees with the ledger (and with a return already filed for August).
  it.fails("F-T6 August GST summary equals August movement on the GST payable ledger when the invoice is voided in September", async () => {
    const p = await party("Void Later");
    const id = await invoice(p, "2026-08-01", "2026-08-31", [ln("1000", "100000", 1800)]);
    expect((await c.req("POST", `${B()}/invoices/${id}/void`, { date: "2026-09-10" })).statusCode).toBe(200);
    const led = c.json<{ lines: { debitMinor: string; creditMinor: string }[] }>(
      await c.req("GET", `${B()}/reports/ledger?accountId=${gstPayable}&from=2026-08-01&to=2026-08-31`),
    );
    const ledgerAug = led.lines.reduce((s, l) => s + BigInt(l.creditMinor) - BigInt(l.debitMinor), 0n);
    expect(ledgerAug).toBe(18_000n);
    expect(BigInt((await gst("2026-08-01", "2026-08-31")).outputTaxMinor)).toBe(ledgerAug);
  });

  it("with no voids, the summary equals the ledger for the same period", async () => {
    const led = c.json<{ lines: { debitMinor: string; creditMinor: string }[] }>(
      await c.req("GET", `${B()}/reports/ledger?accountId=${gstPayable}&from=2026-04-01&to=2026-04-30`),
    );
    // April: INV paise 9,348 + the voided 18,000 and its reversal (-18,000) in the same month
    const net = led.lines.reduce((s, l) => s + BigInt(l.creditMinor) - BigInt(l.debitMinor), 0n);
    expect(BigInt((await gst("2026-04-01", "2026-04-30")).outputTaxMinor)).toBe(net);
    expect(net).toBe(9_348n);
  });
});

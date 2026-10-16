/**
 * Labelled samples of every other kind of document, as OCR reads them. Used to score classification and the
 * extractors; see fixtures.receipts.ts for the receipts.
 */
import type { DocKind } from "./types.js";

export interface DocSample {
  id: string;
  kind: DocKind;
  text: string;
  expected: Record<string, string | number | boolean>;
}

export const OTHER_DOCS: DocSample[] = [
  {
    id: "electricity-bill",
    kind: "bill",
    expected: { category: "electricity", dueDate: "2026-10-28", amountMinor: 184750, billDate: "2026-10-12" },
    text: `BSES Rajdhani Power Limited
Electricity Bill
Consumer No: 150219873
Bill Date: 12-10-2026
Billing Period: 01-09-2026 to 30-09-2026
Units Consumed: 412 kWh
Previous Reading 10442   Current Reading 10854
Current Charges                1,712.50
Late Payment Surcharge            0.00
Taxes and Duties                135.00
Total Amount Payable         Rs. 1,847.50
Due Date: 28-10-2026
Pay by 28-10-2026 to avoid late fee`,
  },
  {
    id: "credit-card-statement",
    kind: "bill",
    expected: { category: "credit card", dueDate: "2026-10-20", amountMinor: 4218055, minimumDue: 210903 },
    text: `HDFC Bank Credit Card
Statement Date: 01/10/2026
Card No: 4012 XXXX XXXX 8812
Credit Limit        2,00,000.00
Available Credit    1,57,819.45
Total Amount Due     42,180.55
Minimum Amount Due    2,109.03
Payment Due Date: 20/10/2026`,
  },
  {
    id: "airtel-postpaid",
    kind: "bill",
    expected: { category: "mobile", dueDate: "2026-10-30", amountMinor: 59900 },
    text: `airtel
Postpaid Bill for 98765 43210
Bill No: 7002199314
Bill Date: 15 Oct 2026
Plan: Infinity 599
Amount Due   599.00
Due Date 30 Oct 2026
Pay now using the Airtel Thanks app`,
  },
  {
    id: "health-policy",
    kind: "policy",
    expected: {
      insurer: "Star Health and Allied Insurance Co. Ltd.",
      policyNo: "P/700011/01/2027/003412",
      coverMinor: 1000000000,
      premiumMinor: 2475600,
      frequency: "annual",
      startsOn: "2026-11-05",
      endsOn: "2027-11-04",
      kind: "health",
      nominee: "Priya Rao",
    },
    text: `Star Health and Allied Insurance Co. Ltd.
Policy Schedule
Plan: Family Health Optima
Policy No: P/700011/01/2027/003412
Policyholder: Mr Aarav Rao
Policy Period: From 05/11/2026 To 04/11/2027
Sum Insured     Rs. 1,00,00,000
Premium (excluding GST)     20,980.00
GST @ 18%                    3,776.40
Total Premium Payable       24,756.00
Premium Payment Mode: Annual
Nominee: Priya Rao
Cashless hospitalisation at network hospitals`,
  },
  {
    id: "term-policy",
    kind: "policy",
    expected: {
      insurer: "HDFC Life Insurance Company Limited",
      policyNo: "21349876",
      coverMinor: 2500000000,
      premiumMinor: 3118000,
      frequency: "annual",
      startsOn: "2025-12-01",
      nextDueOn: "2026-12-01",
      kind: "term",
    },
    text: `HDFC Life Insurance Company Limited
Policy Document - Click 2 Protect Life (Term Plan)
Policy Number: 21349876
Life Assured: Aarav Rao
Date of Commencement: 01/12/2025
Sum Assured: Rs. 2.5 crore
Annual Premium: Rs. 31,180.00
Premium Due Date: 01/12/2026
Nominee Name: Priya Rao`,
  },
  {
    id: "rent-agreement",
    kind: "lease",
    expected: {
      landlord: "Suresh Kumar Mehta",
      address: "Flat No. 402, Sunrise Heights, Baner Road, Pune 411045",
      tenant: "Aarav Rao",
      rentMinor: 3200000,
      depositMinor: 9600000,
      termMonths: 11,
      startsOn: "2026-11-01",
      endsOn: "2027-09-30",
      lockInMonths: 6,
      escalationPct: 5,
      rentDueDay: 5,
    },
    text: `LEAVE AND LICENSE AGREEMENT
This Agreement is made at Pune on this 20th day of October 2026 between Mr Suresh Kumar Mehta, aged 58 years, residing at Baner, Pune (hereinafter called the Licensor) and Mr Aarav Rao, aged 27 years, residing at Hinjewadi, Pune (hereinafter called the Licensee).
WHEREAS the Licensor is the owner of Flat No. 402, Sunrise Heights, Baner Road, Pune 411045.
The licence shall commence from 01/11/2026 for a period of 11 (eleven) months.
The monthly rent shall be Rs. 32,000/- payable on or before the 5th day of each English calendar month.
The Licensee has paid a refundable security deposit of Rs. 96,000/-.
There shall be a lock-in period of 6 months. The rent shall be subject to an increase of 5% on renewal.`,
  },
  {
    id: "payslip-tallies",
    kind: "payslip",
    expected: {
      employer: "Infosys Technologies Pvt Ltd",
      month: "2026-09",
      grossMinor: 15000000,
      deductionsMinor: 3350000,
      netMinor: 11650000,
      tally: "ok",
    },
    text: `Infosys Technologies Pvt Ltd
Payslip for the month of September 2026
Employee Name: Aarav Rao      Employee ID: 77120
Earnings                      Amount      Deductions                Amount
Basic                      75,000.00      Provident Fund            9,000.00
HRA                        37,500.00      Professional Tax            200.00
Special Allowance          37,500.00      Income Tax (TDS)         24,300.00
Gross Earnings          1,50,000.00      Total Deductions         33,500.00
Net Pay                 1,16,500.00`,
  },
  {
    id: "payslip-misread",
    kind: "payslip",
    expected: { month: "2026-09", grossMinor: 8000000, netMinor: 6500000, tally: "mismatch" },
    text: `Acme Software Solutions Pvt Ltd
Salary Slip - September 2026
Employee Name: Neha Singh
Earnings                   Amount     Deductions            Amount
Basic                   40,000.00     PF                  4,800.00
HRA                     20,000.00     PT                    200.00
Allowance               20,000.00     TDS                 4,500.00
Gross Salary          80,000.00       Total Deductions    9,500.00
Net Salary            65,000.00`,
  },
  {
    id: "bank-statement",
    kind: "statement",
    expected: {},
    text: `HDFC BANK LIMITED
Statement of Account
Date        Narration                          Chq/Ref No   Withdrawal   Deposit     Balance
01/10/26    UPI-SWIGGY-ORDER-1                 0001         450.00                   99,550.00
02/10/26    SALARY SEPTEMBER                   0002                      1,16,500.00  2,16,050.00
03/10/26    UPI-AMAZON-PAY                     0003         1,299.00                 2,14,751.00
05/10/26    ELECTRICITY BILL BSES              0004         1,847.50                 2,12,903.50
07/10/26    NEFT-RENT-SURESH MEHTA             0005         32,000.00                1,80,903.50
09/10/26    ATM WDL                            0006         5,000.00                 1,75,903.50
Opening Balance 1,00,000.00   Closing Balance 1,75,903.50`,
  },
  {
    id: "aadhaar-card",
    kind: "identity",
    expected: {},
    text: `Government of India
Unique Identification Authority of India
Aarav Rao
DOB: 14/03/1999
Male
XXXX XXXX 4821
Aadhaar - Aam Aadmi ka Adhikar`,
  },
  {
    id: "handwritten-note",
    kind: "other",
    expected: {},
    text: `meeting notes
call plumber about leak
buy milk`,
  },
];

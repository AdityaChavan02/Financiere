/**
 * A labelled sample set of receipt-like documents as an OCR engine would read them (text only, with the sort of
 * damage real photos cause). The tests score the extractors against it field by field, so a change that makes
 * reading worse shows up as a number, not a feeling.
 */
export interface Sample<E> {
  id: string;
  text: string;
  kind: string;
  expected: E;
}

export interface ReceiptExpected {
  merchant?: string;
  date?: string;
  totalMinor?: number;
  taxMinor?: number;
  itemCount?: number;
  mode?: "upi" | "card" | "cash";
  last4?: string;
  tally?: "ok" | "mismatch";
}

export const RECEIPTS: Sample<ReceiptExpected>[] = [
  {
    id: "restaurant-gst-exclusive",
    kind: "receipt",
    text: `HOTEL SAGAR RATNA
Ph: 011-23456789
GSTIN: 07AAACS1234F1Z5
Bill No: 4521      Table: 12
Date: 12/10/2026    Time: 20:15
Item               Qty    Rate     Amount
Paneer Tikka        1    280.00    280.00
Butter Naan         4     55.00    220.00
Dal Makhani         1    240.00    240.00
Sub Total                          740.00
CGST @2.5%                          18.50
SGST @2.5%                          18.50
Grand Total                        777.00
Paid by UPI
Thank you, visit again`,
    expected: {
      merchant: "HOTEL SAGAR RATNA",
      date: "2026-10-12",
      totalMinor: 77700,
      taxMinor: 3700,
      itemCount: 3,
      mode: "upi",
      tally: "ok",
    },
  },
  {
    id: "supermarket-inclusive",
    kind: "receipt",
    text: `D MART
AVENUE SUPERMARTS LTD
GSTIN 27AAFCA1234F1ZP
TAX INVOICE
Bill No: B-88213   Date: 03-10-2026 18:42
S.No Item          HSN   Qty   Rate    Amount
1 TOOR DAL 1KG     0713   1   150.00   150.00
2 AMUL BUTTER 500G 0405   2   270.00   540.00
3 MILK 1L          0401   3    66.00   198.00
Total Items: 6
Sub Total                            888.00
Net Amount                           888.00
CGST 2.5%                             16.89
SGST 2.5%                             16.89
Paid by Card XXXX4321
Thank you`,
    expected: {
      merchant: "D MART",
      date: "2026-10-03",
      totalMinor: 88800,
      itemCount: 3,
      mode: "card",
      last4: "4321",
      tally: "ok",
    },
  },
  {
    id: "fuel-pump",
    kind: "receipt",
    text: `INDIAN OIL
SHARMA FUEL STATION
Receipt No 00871
Date 06/10/2026
Product    PETROL
Rate/Ltr   104.21
Volume(Ltr) 14.38
Amount     Rs. 1,498.00
Total      Rs. 1,498.00
Cash`,
    expected: { merchant: "INDIAN OIL", date: "2026-10-06", totalMinor: 149800, mode: "cash" },
  },
  {
    id: "gpay-screenshot",
    kind: "receipt",
    text: `Payment successful
Paid to
Swiggy Instamart
₹ 456
12 Oct 2026, 7:32 PM
UPI transaction ID
428831209934
From: HDFC Bank ••1234
Google Pay`,
    expected: {
      merchant: "Swiggy Instamart",
      date: "2026-10-12",
      totalMinor: 45600,
      mode: "upi",
      last4: "1234",
    },
  },
  {
    id: "pharmacy-ocr-noise",
    kind: "receipt",
    text: `APOLLO PHARMACY
Store No 2231, Koramangala
Cash Memo No: 77120   Dt: 09-lO-2026
Crocin 650 Strip     2    31.50    63.00
Dolo 650             1    30.91    30.91
Vitamin C Tab        1   129.00   129.00
Total Items 3
Round off                          0.09
Net Amount                       223.0O
Thank you for shopping`,
    expected: {
      merchant: "APOLLO PHARMACY",
      date: "2026-10-09",
      totalMinor: 22300,
      itemCount: 3,
      tally: "ok",
    },
  },
  {
    id: "cafe-small",
    kind: "receipt",
    text: `THIRD WAVE COFFEE
Order #A-1042
12/10/26 09:05
Flat White          1     280.00
Croissant           1     190.00
Subtotal                 470.00
GST 5%                    23.50
Total                    493.50
Card ending 8812`,
    expected: {
      merchant: "THIRD WAVE COFFEE",
      date: "2026-10-12",
      totalMinor: 49350,
      taxMinor: 2350,
      itemCount: 2,
      mode: "card",
      last4: "8812",
      tally: "ok",
    },
  },
  {
    id: "electronics-invoice",
    kind: "receipt",
    text: `CROMA
Infiniti Retail Ltd
GSTIN: 27AABCI1234A1ZB
Invoice No: CR-2210-8890
Invoice Date: 28/09/2026
Description                 Qty     Amount
Boat Airdopes 141            1     1,299.00
HDMI Cable 2m                1       399.00
Discount                              -100.00
Total Amount Payable                1,598.00
Mode of Payment: UPI`,
    expected: {
      merchant: "CROMA",
      date: "2026-09-28",
      totalMinor: 159800,
      itemCount: 2,
      mode: "upi",
      tally: "ok",
    },
  },
  {
    id: "wrong-total-mismatch",
    kind: "receipt",
    text: `CORNER KIRANA
Date: 11/10/2026
Atta 5kg         1    245.00
Sugar 1kg        2     46.00     92.00
Oil 1L           1    168.00
Total                         600.00`,
    expected: { merchant: "CORNER KIRANA", date: "2026-10-11", totalMinor: 60000, tally: "mismatch" },
  },
];

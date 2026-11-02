# Ledger integrity check (read-only, aggregates only)

Scope: database container financer-db-1, SELECT only, run 2 Nov 2026 (database CURRENT_DATE 2026-11-02).
Privacy: no payee, name, email, memo, account name or row-level personal data. Households and accounts are
anonymous row numbers (ordered by creation time), not ids. Amounts in rupees. Method per
financial-logic-audit SKILL.md section 5.

Totals: 16 accounts, 2,720 transactions, 5 households (3 with accounts), 11 import batches, 77 transfer groups.

## 1. Stored running totals vs transactions
- 16 accounts checked. Total mismatches: 0. Count mismatches: 0. Gap: 0.00.
- Orphan account_totals rows: 0. Accounts with transactions but no totals row: 0.
- Result: PASS.

## 2. account_balances view vs opening + transactions
- Accounts where the view differs from opening + transactions: 2 of 16.
  - Property-type account (manual valuation): +4,00,000.00 (view uses latest valuation). By design.
  - Investment account with no transactions: +53,393.60 (view adds holdings value). By design.
- Net difference: +4,53,393.60. Unexplained by ledger or design: 0.00.
- Result: explained, no ledger defect. Manual valuations and holdings need CA sign-off that they are current.

## 3. Transfers
- 77 transfer groups. Every group has exactly 2 legs, one in and one out, net 0.00. Absolute net: 0.00.
- Orphan legs: 0. Legs in different groups: 0. Transfer rows linked to missing transactions: 0.
- Result: PASS.

## 4. Links, categories, future dates
- Transactions without household: 0. Without account: 0. Account or household missing or mismatched: 0.
- Transactions without a category: 1,464 (53.8%). All are non-transfer and included in balances.
  Net +1,71,117.94 (money out -7,70,338.99; money in +9,41,456.93). Finding S2: uncategorised rows reach
  "left to spend" totals.
- Future-dated transactions (after 2 Nov 2026): 0 rows, 0.00 counted in today's balance.
- Excluded transactions: 0.

## 5. Import batches
- 11 batches, 3 accounts. Declared imported count equals actual rows for all 11.
- 4 batches imported nothing (all rows skipped as duplicates). 5 batches have skipped rows.
- 1 batch has no period, opening or closing (21 rows, +20,725.00, unverified). It cannot be chained.
- Same-account batch periods overlap in 6 pairs.
- Opening does not equal the previous closing (by period and date), in the account chains:
  - Household 5, account 1:
    - 2 Apr to 31 Aug 2026: no statement. Closing 5,65,656.26 (1 Apr) vs next opening 5,82,617.67 (1 Sep): gap +16,961.41.
    - 7-8 Oct overlap: statement opening 5,20,739.16 vs prior closing 5,15,839.16: +4,900.00 (conflict; batch imported 0).
    - 12-13 Oct overlap: batch opening 5,06,314.07 vs prior closing 5,03,093.07: +3,221.00 (conflict; batch imported 0).
    - 9-17 Oct batch closes 5,16,858.07 against 11-13 Oct opening 5,07,236.44: -9,621.63 (conflict).
  - Household 1, account 1 (cash): account opening 5,05,935.07 dated 12 Oct 2026, but the 1 Sep statement opens at 5,82,617.67. Gap 76,682.60 on the 8 Oct statement close (books 4,39,156.56 vs statement 5,15,839.16).
  - Household 1, account 2: 11-13 Oct batch conflicts with 9-17 Oct batch by -9,621.63 (same conflict as above).
- Batch figures identical across accounts in 3 pairs (see section 7).

## 6. Duplicates (same account, date, amount)
- 200 groups, 502 rows, 302 surplus rows. All non-transfer. Net of rows in groups: -35,165.32.
- No group spans two batches. External keys are unique per account (0 duplicate keys).
- Result: not proven duplicates; they look like same-day repeats. Needs review, not a finding.

## 7. Cross-household duplication (new finding, S1 if households are combined anywhere)
- All 371 transactions of household 1 match a transaction in household 5 by external key, date and amount.
- The 3 identical batch pairs are between household 1 and household 5.
- Household 1 holds a copy of household 5's statement data. Net worth or any total that sums households double counts it.

## 8. The gap of about 27,100 rupees
- Books at 17 Oct 2026 (household 5, account 1): 4,99,896.66.
- Last statement closing by start date: 5,27,039.07 (batch 12-14 Oct, all 21 rows skipped).
- Gap: 27,142.41 = 16,961.41 + 10,181.00.
  - 16,961.41: the 2 Apr to 31 Aug 2026 break. It is carried into every later statement date. At 14 Oct the like-for-like gap is 16,961.41 (books 5,10,077.66 vs statement 5,27,039.07).
  - 10,181.00: a date mismatch. The statement falls from 5,27,039.07 (14 Oct) to 5,16,858.07 (17 Oct). The books are compared at 17 Oct.
- Against the 17 Oct statement close (5,16,858.07) the gap is 16,961.41.
- Excluding the 4,900.00 and 3,221.00 overlap conflicts, the gap is not changed: they are inconsistencies between statements, not book movements.

## Conclusions
1. Ledger arithmetic is sound: totals, transfers and links pass (checks 1, 3, 4 links).
2. Real defects to fix or evidence:
   a. Household 5 books are 16,961.41 below statements from 8 Oct onwards. Need the 2 Apr to 31 Aug 2026 statement or an opening adjustment, with CA sign-off (S1).
   b. Household 1 duplicates household 5's transactions (371 rows) and batches (S1 if totals are combined).
   c. Household 1 cash account opening (12 Oct) does not match its 1 Sep statement; gap 76,682.60 (S1).
   d. Overlapping and contradictory statement batches for household 5 and household 1 (S2).
   e. 1,464 uncategorised rows (S2).
   f. One unverified batch with no period, opening or closing (S2).
3. Not verified: tax, GST and TDS are out of scope. Property and holdings values are estimates pending CA review.

Counts and sums only. Source query results are not stored in this file.

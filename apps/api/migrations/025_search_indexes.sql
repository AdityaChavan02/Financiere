-- Indexes for the two screens that read a household's whole history.
--
-- Search as you type ("food", "12,500") looks at payee, memo, notes and amount. Payee and memo had trigram indexes;
-- notes and amount did not, and one unindexed branch forces a walk through every transaction (150 ms on 60,000).
-- With all four indexed the search is a bitmap union and finishes in a few milliseconds.
CREATE INDEX tx_notes_trgm ON transactions USING gin (notes gin_trgm_ops);
CREATE INDEX tx_household_amount ON transactions (household_id, amount_minor);

-- The categories screen counts, per category, the transactions in accounts the person can see. With the account in
-- the index that is an index-only scan: no visit to the table at all.
CREATE INDEX tx_category_account ON transactions (household_id, category_id, account_id) WHERE category_id IS NOT NULL;

-- 019_wealth_links: a recorded property can be tied to the account that already holds its value, so the
-- same flat is never counted twice. An unlinked property's own value counts in net worth.
ALTER TABLE properties
  ADD COLUMN account_id uuid REFERENCES accounts(id) ON DELETE SET NULL;
CREATE INDEX properties_account ON properties (account_id) WHERE account_id IS NOT NULL;

-- The accounts a person may see, as a set.
--
-- acct_visible(account, person) answers the same question for one row, but Postgres has to call it once per
-- transaction: on a household with 60,000 transactions that was 640 ms of the 660 ms a category count took. Asked as
-- "account IN (SELECT visible_accounts(person))" the set is built once per statement and each row is a hash lookup
-- (41 ms for the same query). The rule is the same as acct_visible's: a person sees accounts shared with the
-- household, their own, and those shared with them; with no person given, everything. acct_visible stays for the
-- places that check a single account.
CREATE FUNCTION visible_accounts(person uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
  SELECT x.id FROM accounts x
   WHERE person IS NULL
      OR x.visibility = 'household'
      OR x.owner_user_id = person
      OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = x.id AND s.user_id = person)
$$;

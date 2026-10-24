-- 031_category_source: a transaction can now say HOW its category was chosen, beyond '' (none), 'user' (the person, or
-- a choice they made before) and 'rule' (their rule): 'dictionary' (the built-in Indian merchant list) and 'keyword'
-- (the category tree's own words). Only the allowed values widen; nothing existing changes and no data moves.
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_categorized_by_check;
ALTER TABLE transactions
  ADD CONSTRAINT transactions_categorized_by_check
  CHECK (categorized_by IN ('', 'user', 'rule', 'dictionary', 'keyword'));

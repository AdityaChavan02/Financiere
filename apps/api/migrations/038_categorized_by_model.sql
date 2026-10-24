-- 038_categorized_by_model: a category can now be a model's guess, learned from this household's own history
-- (categorized_by = 'model'). Only the allowed values widen; nothing existing changes and no data moves.
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_categorized_by_check;
ALTER TABLE transactions
  ADD CONSTRAINT transactions_categorized_by_check
  CHECK (categorized_by IN ('', 'user', 'learned', 'rule', 'dictionary', 'keyword', 'model'));

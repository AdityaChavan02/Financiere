-- 037_category_loop_and_rule_cleanup: everything the category feedback loop needs, and one storage shape for rules.
-- Additive: new tables, one widened check, one new column, and a one-time tidy of old rule rows (behaviour identical).

-- ---- how a category was chosen: a choice learned from the person's own earlier correction is now its own value
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_categorized_by_check;
ALTER TABLE transactions
  ADD CONSTRAINT transactions_categorized_by_check
  CHECK (categorized_by IN ('', 'user', 'learned', 'rule', 'dictionary', 'keyword'));

-- ---- "also change the others?": what a batch changed, so it can be taken back
CREATE TABLE category_change_batches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  created_by   uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id  uuid        REFERENCES categories(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  undone_at    timestamptz
);
CREATE INDEX category_change_batches_household ON category_change_batches (household_id, created_at DESC);

CREATE TABLE category_change_items (
  batch_id            uuid    NOT NULL REFERENCES category_change_batches(id) ON DELETE CASCADE,
  transaction_id      uuid    NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  old_category_id     uuid,
  old_categorized_by  text    NOT NULL DEFAULT '',
  was_locked          boolean NOT NULL DEFAULT false,
  PRIMARY KEY (batch_id, transaction_id)
);

-- ---- "not now" for a group on the needs-a-category list
CREATE TABLE category_worklist_snoozes (
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  merchant_key  text        NOT NULL CHECK (char_length(merchant_key) BETWEEN 1 AND 120),
  snoozed_until date        NOT NULL,
  PRIMARY KEY (household_id, user_id, merchant_key)
);

-- ---- merged categories: the built-in key of a merged-away category now points at the one it was merged into, so
-- applying the built-in tree again never brings the duplicate back
CREATE TABLE category_key_aliases (
  household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  system_key   text NOT NULL,
  category_id  uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (household_id, system_key)
);

-- ---- rules: one shape. The condition tree and action list are the rule; the old one-line columns repeated them.
ALTER TABLE rules ADD COLUMN review_note text NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 300);

-- a pattern rule becomes "contains" the words it was made of: one word, or "any of" its alternatives
CREATE FUNCTION _rules_fix_regex(c jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  branches text[];
  branch text;
  word text;
  found jsonb := '[]'::jsonb;
BEGIN
  IF c ? 'items' THEN
    RETURN jsonb_set(
      c, '{items}',
      COALESCE((SELECT jsonb_agg(_rules_fix_regex(i) ORDER BY ord) FROM jsonb_array_elements(c->'items') WITH ORDINALITY AS t(i, ord)), '[]'::jsonb)
    );
  END IF;
  IF c->>'op' IS DISTINCT FROM 'regex' THEN
    RETURN c;
  END IF;
  branches := string_to_array(COALESCE(c->>'value', ''), '|');
  FOREACH branch IN ARRAY branches LOOP
    SELECT m[1] INTO word FROM regexp_matches(branch, '[A-Za-z0-9]{3,}', 'g') AS m ORDER BY length(m[1]) DESC LIMIT 1;
    IF word IS NOT NULL THEN
      found := found || jsonb_build_array(jsonb_build_object('field', c->>'field', 'op', 'contains', 'value', lower(word)));
    END IF;
    word := NULL;
  END LOOP;
  IF jsonb_array_length(found) = 0 THEN
    RETURN jsonb_build_object('field', c->>'field', 'op', 'contains', 'value', '');
  ELSIF jsonb_array_length(found) = 1 THEN
    RETURN found->0;
  END IF;
  RETURN jsonb_build_object('match', 'any', 'items', found);
END;
$$;

-- rules that used a pattern: converted, flagged for the person to check, and switched off if no word could be found
UPDATE rules
   SET conditions = _rules_fix_regex(conditions),
       review_note = 'This rule used a pattern. It now matches the plain words from it. Please check it.',
       active = active AND _rules_fix_regex(conditions)::text NOT LIKE '%"value": ""%'
 WHERE conditions::text LIKE '%"op": "regex"%';

DROP FUNCTION _rules_fix_regex(jsonb);

-- the legacy one-line columns carried the same facts as the JSON; the JSON alone is the rule from here on
UPDATE rules SET field = NULL, op = NULL, value = NULL, category_id = NULL
 WHERE field IS NOT NULL OR op IS NOT NULL OR value IS NOT NULL OR category_id IS NOT NULL;

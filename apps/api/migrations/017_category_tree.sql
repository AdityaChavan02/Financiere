-- 017_category_tree: categories become a real tree. The same name may now appear under different parents
-- ("Other" under Travel and under Health), and built-in categories carry a stable key so the catalogue can
-- grow without duplicating anything a household already has.

ALTER TABLE categories DROP CONSTRAINT IF EXISTS categories_household_id_name_key;

CREATE UNIQUE INDEX categories_unique_sibling
  ON categories (household_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

ALTER TABLE categories ADD COLUMN system_key text;
CREATE UNIQUE INDEX categories_system_key ON categories (household_id, system_key) WHERE system_key IS NOT NULL;
CREATE INDEX categories_parent ON categories (parent_id) WHERE parent_id IS NOT NULL;

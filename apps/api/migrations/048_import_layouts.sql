-- 048_import_layouts: the column match of a statement whose balances added up, kept per household under the statement's
-- headings, so the next statement with the same headings starts from it. It holds column numbers and heading words only
-- (no amounts, dates or narrations). Additive only.
CREATE TABLE import_layouts (
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  signature    text        NOT NULL,
  mapping      jsonb       NOT NULL,
  used         integer     NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, signature)
);

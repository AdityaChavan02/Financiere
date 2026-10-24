-- 004_import_map: remembers which source record became which Financer record, so a data migration
-- (for example from an earlier installation) can be re-run safely: nothing is imported twice.
CREATE TABLE import_map (
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  source        text        NOT NULL,                 -- the system it came from
  entity        text        NOT NULL,                 -- 'account' | 'category' | 'transaction'
  source_id     text        NOT NULL,
  target_id     uuid        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, source, entity, source_id)
);

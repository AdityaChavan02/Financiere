-- 032_insight_dismissals: what a person did with an insight (dismissed it, or put it off for a while), so a false
-- alarm stops coming back, and the day a repeating reminder is anchored to, so "the 31st" does not drift to the 28th.
CREATE TABLE insight_dismissals (
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  insight_key  text        NOT NULL CHECK (char_length(insight_key) BETWEEN 1 AND 200),
  state        text        NOT NULL CHECK (state IN ('dismissed','snoozed')),
  until        date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, insight_key),
  CHECK (state <> 'snoozed' OR until IS NOT NULL)
);
CREATE INDEX insight_dismissals_household ON insight_dismissals (household_id);

ALTER TABLE reminders ADD COLUMN anchor_day int CHECK (anchor_day BETWEEN 1 AND 31);
UPDATE reminders SET anchor_day = extract(day FROM due_on)::int;

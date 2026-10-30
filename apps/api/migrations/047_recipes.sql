-- 047_recipes: saved multi-step requests built from the action registry ("on salary day, move 20% to savings").
-- A recipe never moves money by itself: running one only PREPARES each step, and every change to data waits on a confirm card
-- exactly as if the person had asked for it in the assistant. A recipe marked "trust" is prepared ahead of its day so the
-- cards are waiting; it is still the person's Accept that does the work. Additive only.
CREATE TABLE recipes (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id     uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  owner_user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  steps            jsonb       NOT NULL,
  schedule         jsonb       NOT NULL DEFAULT '{"kind":"manual"}'::jsonb,
  trust            boolean     NOT NULL DEFAULT false,
  last_prepared_on date,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recipes_household ON recipes (household_id);

-- the run log: what each run prepared, did or could not do
CREATE TABLE recipe_runs (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id    uuid        NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      uuid        REFERENCES users(id) ON DELETE SET NULL,
  trigger      text        NOT NULL CHECK (trigger IN ('manual', 'schedule')),
  outcome      jsonb       NOT NULL,
  ran_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recipe_runs_recipe ON recipe_runs (recipe_id, ran_at DESC);

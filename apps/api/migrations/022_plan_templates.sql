-- 022_plan_templates: ways of looking after money that a person made themselves. The built-in templates live in
-- code (packages/core planTemplates.ts); only a person's own are stored. Private to the person who made them.

CREATE TABLE plan_templates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- the questions they answered, so the template can be edited and rebuilt the same way
  answers      jsonb       NOT NULL,
  -- the template built from those answers
  spec         jsonb       NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plan_templates_user ON plan_templates (user_id, created_at);

-- 016_boards_prefs: whiteboards (sticky notes, flowcharts, cards that point at real records) and per-person
-- interface preferences (dashboard layout) that follow the person to any device.

CREATE TABLE boards (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title        text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  created_by   uuid        REFERENCES users(id) ON DELETE SET NULL,
  -- {nodes: [...], edges: [...], viewport: {x,y,zoom}}; validated and size-capped by the API
  doc          jsonb       NOT NULL DEFAULT '{"nodes":[],"edges":[]}'::jsonb,
  -- bumped on every save; a save carries the version it was based on, so two editors never silently overwrite
  version      integer     NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX boards_household ON boards (household_id, updated_at DESC);

CREATE TABLE user_preferences (
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        text        NOT NULL CHECK (char_length(key) BETWEEN 1 AND 60),
  value      jsonb       NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

-- 014_notifications: reminders people set, and the per-person state of the derived notification feed.
--
-- The feed itself is NOT stored: it is computed from bills, trials, documents, goals and proposals each time,
-- so it can never disagree with the data and never needs a backfill. Only what a person did with an item
-- (read, snoozed, dismissed) is kept, keyed by a stable string such as 'bill:<occurrence>:due'.

CREATE TABLE notification_state (
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        text        NOT NULL CHECK (char_length(key) BETWEEN 1 AND 200),
  state      text        NOT NULL CHECK (state IN ('read','dismissed','snoozed')),
  until      timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key),
  CHECK (state <> 'snoozed' OR until IS NOT NULL)
);
CREATE INDEX notification_state_old ON notification_state (updated_at);

-- A reminder is "tell me on this day". user_id NULL = the whole household sees it.
CREATE TABLE reminders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  created_by   uuid        REFERENCES users(id) ON DELETE SET NULL,
  user_id      uuid        REFERENCES users(id) ON DELETE CASCADE,
  title        text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 140),
  note         text        NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  due_on       date        NOT NULL,
  repeat       text        NOT NULL DEFAULT 'none' CHECK (repeat IN ('none','weekly','monthly','yearly')),
  done_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reminders_open ON reminders (household_id, due_on) WHERE done_at IS NULL;

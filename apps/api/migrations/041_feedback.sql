-- 041_feedback: what a person writes in the Help form, or asks Warren to write for them. It is kept on this computer and
-- marked "waiting" until there is somewhere to send it; nothing is ever sent without the person pressing Send. A
-- screenshot, if the person chose to attach one, is sealed with the install's field key. Additive only.
CREATE TABLE feedback_messages (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id        uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind           text        NOT NULL CHECK (kind IN ('question', 'suggestion', 'improvement', 'error')),
  message        text        NOT NULL CHECK (char_length(message) BETWEEN 1 AND 2000),
  screen         text        NOT NULL DEFAULT '' CHECK (char_length(screen) <= 200),
  app_version    text        NOT NULL DEFAULT '' CHECK (char_length(app_version) <= 40),
  screenshot_enc bytea,
  via            text        NOT NULL DEFAULT 'form' CHECK (via IN ('form', 'warren')),
  status         text        NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sent')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  sent_at        timestamptz
);
CREATE INDEX feedback_user ON feedback_messages (user_id, created_at DESC);

-- 006_platform: the foundations every later feature stands on.
--   * pgvector            semantic search over transactions, documents and notes (768-dim embeddings)
--   * jobs                a PostgreSQL-backed work queue (FOR UPDATE SKIP LOCKED): OCR, embeddings, reports, syncs
--   * action_runs         one row per capability invocation, whoever asked (a person, the API, an agent)
--   * agent_*             conversations with the assistant and the actions it proposed

CREATE EXTENSION IF NOT EXISTS vector;

-- ------------------------------------------------------------------ job queue
CREATE TABLE jobs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        REFERENCES households(id) ON DELETE CASCADE,   -- null = system job
  kind          text        NOT NULL CHECK (kind ~ '^[a-z0-9_.]{1,60}$'),
  payload       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status        text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','cancelled')),
  run_at        timestamptz NOT NULL DEFAULT now(),
  attempts      integer     NOT NULL DEFAULT 0,
  max_attempts  integer     NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  locked_by     text,
  locked_at     timestamptz,
  last_error    text        NOT NULL DEFAULT '',
  result        jsonb,
  dedupe_key    text,                                                      -- at most one live job per key
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
-- the claim query scans only live work
CREATE INDEX jobs_claim ON jobs (run_at) WHERE status = 'queued';
CREATE UNIQUE INDEX jobs_dedupe ON jobs (kind, dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued','running');
CREATE INDEX jobs_household ON jobs (household_id, created_at DESC);

-- ------------------------------------------------------------------ action log
CREATE TABLE action_runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id    uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id         uuid        REFERENCES users(id) ON DELETE SET NULL,
  action          text        NOT NULL,
  source          text        NOT NULL CHECK (source IN ('ui','api','agent','voice','cli','job')),
  risk_class      text        NOT NULL CHECK (risk_class IN ('low','medium','high')),
  status          text        NOT NULL CHECK (status IN ('proposed','running','succeeded','failed','rejected','expired')),
  input           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  output          jsonb,
  error           text        NOT NULL DEFAULT '',
  idempotency_key text,
  conversation_id uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);
CREATE UNIQUE INDEX action_runs_idem ON action_runs (household_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX action_runs_household ON action_runs (household_id, created_at DESC);
CREATE INDEX action_runs_pending ON action_runs (household_id, user_id) WHERE status = 'proposed';

-- ------------------------------------------------------------------ assistant conversations
CREATE TABLE agent_conversations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title         text        NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_conversations_user ON agent_conversations (user_id, updated_at DESC);

CREATE TABLE agent_messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid        NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
  role             text        NOT NULL CHECK (role IN ('user','assistant','tool')),
  content          text        NOT NULL DEFAULT '',
  tool_calls       jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_messages_conv ON agent_messages (conversation_id, created_at);

-- ------------------------------------------------------------------ embeddings (semantic search)
CREATE TABLE embeddings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  subject_type  text        NOT NULL CHECK (subject_type IN ('transaction','document','note','merchant')),
  subject_id    uuid        NOT NULL,
  model         text        NOT NULL,
  embedding     vector(768) NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject_type, subject_id, model)
);
CREATE INDEX embeddings_household ON embeddings (household_id, subject_type);
CREATE INDEX embeddings_hnsw ON embeddings USING hnsw (embedding vector_cosine_ops);

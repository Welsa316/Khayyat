-- Execution providers and the remote MCP server.
--
-- The local Claude Code worker stays the primary executor. External agents
-- (ChatGPT, Claude connectors, Cowork scheduled tasks, anything that speaks
-- MCP) are registered executors too: they lease the same tasks from the same
-- queue, and their results go through the same validation and apply path.
-- What an external executor may touch is an explicit allowlist of reasoning
-- task kinds; nothing here can submit, browse, send or change authority.

ALTER TABLE workers ADD COLUMN executor_type text NOT NULL DEFAULT 'claude_code_worker'
  CHECK (executor_type IN ('claude_code_worker', 'mcp_client'));
-- 'anthropic' | 'openai' | other provider label, as registered; informational.
ALTER TABLE workers ADD COLUMN provider text;
-- Task kinds this executor may claim. NULL means "whatever it asks for" and
-- is only allowed for the local worker.
ALTER TABLE workers ADD COLUMN allowed_kinds text[];
ALTER TABLE workers ADD CONSTRAINT workers_external_needs_allowlist
  CHECK (executor_type = 'claude_code_worker' OR allowed_kinds IS NOT NULL);

ALTER TABLE task_executions ADD COLUMN executor_type text NOT NULL DEFAULT 'claude_code_worker';
ALTER TABLE task_executions ADD COLUMN provider text;

-- ---------------------------------------------------------------------------
-- OAuth 2.1 for the MCP server (single owner). Secrets and tokens are stored
-- only as SHA-256 hashes.
-- ---------------------------------------------------------------------------

CREATE TABLE oauth_clients (
  client_id           text PRIMARY KEY,
  client_secret_hash  text,
  client_name         text NOT NULL,
  redirect_uris       text[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 10),
  metadata            jsonb NOT NULL DEFAULT '{}',
  -- Set when Walid approves the client on the consent page: its executor.
  worker_id           uuid REFERENCES workers (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  revoked_at          timestamptz
);

-- An authorization request waiting on Walid's decision in the dashboard.
CREATE TABLE oauth_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  redirect_uri    text NOT NULL,
  code_challenge  text NOT NULL,
  scopes          text[] NOT NULL,
  resource        text,
  state           text,
  expires_at      timestamptz NOT NULL,
  decided_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oauth_codes (
  code_hash       text PRIMARY KEY,
  client_id       text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  redirect_uri    text NOT NULL,
  code_challenge  text NOT NULL,
  scopes          text[] NOT NULL,
  resource        text,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oauth_tokens (
  token_hash   text PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('access', 'refresh')),
  client_id    text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  scopes       text[] NOT NULL,
  resource     text,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  -- Refresh tokens rotate; reuse of a rotated one revokes the whole family.
  family_id    uuid NOT NULL,
  replaced_by  text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_tokens_family ON oauth_tokens (family_id);

-- ---------------------------------------------------------------------------
-- Proposals from external agents land as human actions; sources as
-- watchlist proposals. Neither does anything until Walid approves it.
-- ---------------------------------------------------------------------------

ALTER TABLE human_actions DROP CONSTRAINT human_actions_kind_check;
ALTER TABLE human_actions ADD CONSTRAINT human_actions_kind_check CHECK (kind IN (
  'verify_information', 'auth_required', 'task_failed', 'review_shortlist', 'usage_limit', 'configuration',
  'source_failing', 'captcha', 'mfa', 'sign_in_required', 'account_creation', 'legal_attestation',
  'unknown_question', 'sensitive_answer', 'unsupported_form', 'browser_permission',
  'final_submission_approval', 'document_qa_failed', 'communication_review',
  'interview_scheduling', 'submission_verification', 'follow_up_approval', 'security_concern', 'system_health',
  'agent_proposal'));
ALTER TABLE human_actions ADD COLUMN proposed_by text;

ALTER TABLE employer_watchlist DROP CONSTRAINT employer_watchlist_origin_check;
ALTER TABLE employer_watchlist ADD CONSTRAINT employer_watchlist_origin_check
  CHECK (origin IN ('manual', 'recruiter_suggested', 'seed', 'external_agent'));

INSERT INTO system_settings (key, value, description) VALUES
  ('mcp_enabled', 'false', 'Accept remote MCP connections (ChatGPT, Claude connectors). Off until Walid turns it on.')
ON CONFLICT (key) DO NOTHING;

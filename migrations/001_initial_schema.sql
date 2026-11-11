-- Recruitment agency — initial schema.
-- PostgreSQL is the single source of truth for every workflow state.
-- Enumerations are CHECK constraints (not PG enums) so later phases can
-- extend them with a plain ALTER TABLE ... DROP/ADD CONSTRAINT.

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ===========================================================================
-- Candidate truth file
-- ===========================================================================

CREATE TABLE candidates (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name       text NOT NULL,
  email           text,
  phone           text,
  street_address  text,
  city            text,
  region          text,
  postal_code     text,
  country         text NOT NULL DEFAULT 'US',
  portfolio_url   text,
  github_url      text,
  linkedin_url    text,
  summary         text,
  is_primary      boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
-- Phase 1 is single-candidate; the schema stays multi-candidate-capable.
CREATE UNIQUE INDEX candidates_single_primary ON candidates (is_primary) WHERE is_primary;
CREATE TRIGGER candidates_updated_at BEFORE UPDATE ON candidates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Verbatim, hash-versioned copies of the candidate's own canonical documents.
-- Agents receive this text unaltered; nothing is paraphrased into the record.
CREATE TABLE candidate_source_documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN (
                  'career_truth', 'application_preferences', 'ats_rules',
                  'operating_manual', 'master_resume')),
  label         text NOT NULL,
  source_path   text,
  sha256        text NOT NULL,
  content       text NOT NULL,
  is_current    boolean NOT NULL DEFAULT true,
  imported_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, label, sha256)
);
CREATE UNIQUE INDEX candidate_source_documents_current
  ON candidate_source_documents (candidate_id, label) WHERE is_current;

CREATE TABLE employment_history (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id        uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  organization        text NOT NULL,
  title               text NOT NULL,
  employment_type     text NOT NULL CHECK (employment_type IN (
                        'employee', 'freelance', 'contract', 'co_founder',
                        'tutoring', 'internship', 'other')),
  -- Exact dates are often unverified; keep the candidate's own wording and
  -- only fill structured dates when they are confirmed.
  period_text         text,
  start_date          date,
  end_date            date,
  is_current          boolean NOT NULL DEFAULT false,
  summary             text,
  evidence_labels     text[] NOT NULL DEFAULT '{}',
  verification_note   text,
  source_document_id  uuid REFERENCES candidate_source_documents (id) ON DELETE SET NULL,
  sort_order          integer NOT NULL DEFAULT 0,
  UNIQUE (candidate_id, organization, title)
);

CREATE TABLE projects (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id        uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  slug                text NOT NULL,
  name                text NOT NULL,
  section             text NOT NULL,
  classification      text,
  ownership           text,
  status              text,
  resume_priority     text,
  evidence_labels     text[] NOT NULL DEFAULT '{}',
  summary             text,
  safe_claims         text[] NOT NULL DEFAULT '{}',
  prohibited_claims   text[] NOT NULL DEFAULT '{}',
  source_document_id  uuid REFERENCES candidate_source_documents (id) ON DELETE SET NULL,
  sort_order          integer NOT NULL DEFAULT 0,
  UNIQUE (candidate_id, slug)
);

CREATE TABLE skills (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL,
  normalized_name  text NOT NULL UNIQUE,
  category         text
);

CREATE TABLE candidate_skills (
  candidate_id   uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  skill_id       uuid NOT NULL REFERENCES skills (id) ON DELETE CASCADE,
  support_level  text NOT NULL CHECK (support_level IN (
                   'strong_recent', 'platform_exposure', 'coursework')),
  group_label    text,
  notes          text,
  PRIMARY KEY (candidate_id, skill_id)
);

CREATE TABLE project_skills (
  project_id  uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  skill_id    uuid NOT NULL REFERENCES skills (id) ON DELETE CASCADE,
  layer       text,
  PRIMARY KEY (project_id, skill_id)
);

CREATE TABLE education (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id   uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  institution    text NOT NULL,
  degree         text NOT NULL,
  field_of_study text,
  start_date     date,
  end_date       date,
  gpa            numeric(3, 2),
  status         text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'enrolled')),
  UNIQUE (candidate_id, institution, degree)
);

-- Knockout-relevant facts (citizenship, licenses, clearances, ...).
-- 'unknown' is a first-class state: the evaluator must not guess it.
CREATE TABLE candidate_attributes (
  candidate_id  uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  key           text NOT NULL,
  value         text,
  status        text NOT NULL CHECK (status IN ('confirmed', 'unknown', 'not_applicable')),
  note          text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, key)
);
CREATE TRIGGER candidate_attributes_updated_at BEFORE UPDATE ON candidate_attributes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ===========================================================================
-- Job preferences and evaluation standards
-- ===========================================================================

CREATE TABLE job_categories (
  key                               text PRIMARY KEY,
  label                             text NOT NULL,
  description                       text NOT NULL,
  evaluation_standard               text NOT NULL,
  master_resume_label               text NOT NULL,
  enabled                           boolean NOT NULL DEFAULT true,
  -- Compensation floors (configurable per category).
  min_hourly_rate                   numeric(8, 2),
  min_hourly_rate_with_medical      numeric(8, 2),
  min_annual_salary_full_time       numeric(10, 2),
  part_time_min_hourly_with_medical numeric(8, 2),
  light_presence_relocation_floor   numeric(10, 2),
  full_relocation_floor             numeric(10, 2),
  require_medical_for_part_time     boolean NOT NULL DEFAULT true,
  allow_us_remote                   boolean NOT NULL DEFAULT true,
  local_only                        boolean NOT NULL DEFAULT false,
  -- Deterministic pre-screen vocabulary.
  title_include_patterns            text[] NOT NULL DEFAULT '{}',
  title_exclude_patterns            text[] NOT NULL DEFAULT '{}',
  sort_order                        integer NOT NULL DEFAULT 0,
  updated_at                        timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER job_categories_updated_at BEFORE UPDATE ON job_categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE location_preferences (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('primary_metro', 'secondary_commute', 'us_remote')),
  place         text NOT NULL,
  notes         text,
  UNIQUE (candidate_id, kind, place)
);

CREATE TABLE employer_exclusions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern     text NOT NULL UNIQUE,
  kind        text NOT NULL CHECK (kind IN ('staffing_mill', 'aggregator', 'other')),
  reason      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ===========================================================================
-- Employers, sources, canonical jobs
-- ===========================================================================

CREATE TABLE employers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL,
  normalized_name  text NOT NULL UNIQUE,
  website          text,
  careers_url      text,
  is_local         boolean NOT NULL DEFAULT false,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE discovery_sources (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  adapter               text NOT NULL CHECK (adapter IN ('greenhouse', 'lever', 'ashby')),
  board_token           text NOT NULL,
  employer_id           uuid REFERENCES employers (id) ON DELETE SET NULL,
  display_name          text NOT NULL,
  enabled               boolean NOT NULL DEFAULT true,
  origin                text NOT NULL DEFAULT 'manual',
  last_fetched_at       timestamptz,
  last_status           text CHECK (last_status IN ('ok', 'error', 'not_found')),
  last_error            text,
  last_posting_count    integer,
  last_relevant_count   integer,
  consecutive_failures  integer NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (adapter, board_token)
);

CREATE TABLE jobs (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id          uuid NOT NULL REFERENCES employers (id),
  -- Cross-source dedupe key: normalized employer + title + location key.
  fingerprint          text NOT NULL UNIQUE,
  title                text NOT NULL,
  normalized_title     text NOT NULL,
  category_key         text REFERENCES job_categories (key),
  department           text,
  employment_type      text NOT NULL DEFAULT 'unknown' CHECK (employment_type IN (
                         'full_time', 'part_time', 'contract', 'temporary', 'internship', 'unknown')),
  workplace_type       text NOT NULL DEFAULT 'unknown' CHECK (workplace_type IN (
                         'remote', 'hybrid', 'onsite', 'unknown')),
  location_text        text,
  city                 text,
  region               text,
  country              text,
  remote_scope         text NOT NULL DEFAULT 'unknown' CHECK (remote_scope IN (
                         'us', 'us_restricted', 'global', 'non_us', 'not_remote', 'unknown')),
  remote_restrictions  text,
  salary_min           numeric(12, 2),
  salary_max           numeric(12, 2),
  salary_currency      text,
  salary_period        text CHECK (salary_period IN ('hour', 'year', 'month', 'week')),
  salary_text          text,
  description_text     text,
  posted_at            timestamptz,
  source_updated_at    timestamptz,
  first_seen_at        timestamptz NOT NULL DEFAULT now(),
  last_seen_at         timestamptz NOT NULL DEFAULT now(),
  is_active            boolean NOT NULL DEFAULT true,
  closed_at            timestamptz,
  pipeline_status      text NOT NULL DEFAULT 'awaiting_triage' CHECK (pipeline_status IN (
                         'prescreen_rejected', 'awaiting_triage', 'triage_rejected',
                         'awaiting_evaluation', 'evaluated', 'shortlisted', 'dismissed')),
  prescreen_score      integer NOT NULL DEFAULT 0,
  prescreen_reasons    text[] NOT NULL DEFAULT '{}',
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (salary_min IS NULL OR salary_max IS NULL OR salary_min <= salary_max)
);
CREATE INDEX jobs_pipeline_status ON jobs (pipeline_status, prescreen_score DESC);
CREATE INDEX jobs_last_seen ON jobs (last_seen_at DESC);
CREATE INDEX jobs_employer ON jobs (employer_id);
CREATE INDEX jobs_category ON jobs (category_key);
CREATE TRIGGER jobs_updated_at BEFORE UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One row per listing per source; several postings can map to one canonical job.
CREATE TABLE job_postings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id          uuid NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  source_id       uuid NOT NULL REFERENCES discovery_sources (id),
  source_job_id   text NOT NULL,
  source_url      text NOT NULL,
  apply_url       text,
  content_hash    text NOT NULL,
  raw             jsonb,
  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  is_active       boolean NOT NULL DEFAULT true,
  UNIQUE (source_id, source_job_id)
);
CREATE INDEX job_postings_job ON job_postings (job_id);

CREATE TABLE job_requirements (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id             uuid NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN (
                       'required', 'preferred', 'responsibility', 'knockout', 'benefit')),
  text               text NOT NULL,
  ordinal            integer NOT NULL,
  task_execution_id  uuid,
  UNIQUE (job_id, kind, ordinal)
);

-- ===========================================================================
-- Agents, workflows, tasks, executions
-- ===========================================================================

-- Runtime configuration. Defaults come from agents/*/definition.ts; the
-- dashboard edits these rows, which are authoritative at claim time.
CREATE TABLE agent_configs (
  agent_key         text PRIMARY KEY,
  group_key         text NOT NULL,
  display_name      text NOT NULL,
  description       text NOT NULL,
  phase             integer NOT NULL,
  model             text NOT NULL,
  fallback_model    text,
  effort            text CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max')),
  enabled           boolean NOT NULL DEFAULT true,
  max_concurrency   integer NOT NULL DEFAULT 1 CHECK (max_concurrency BETWEEN 1 AND 8),
  timeout_seconds   integer NOT NULL DEFAULT 600 CHECK (timeout_seconds BETWEEN 30 AND 3600),
  max_turns         integer NOT NULL DEFAULT 4 CHECK (max_turns BETWEEN 1 AND 50),
  daily_run_limit   integer NOT NULL DEFAULT 20 CHECK (daily_run_limit BETWEEN 0 AND 500),
  tools             text[] NOT NULL DEFAULT '{}',
  definition_hash   text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER agent_configs_updated_at BEFORE UPDATE ON agent_configs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE schedules (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key              text NOT NULL UNIQUE,
  label            text NOT NULL,
  workflow_kind    text NOT NULL CHECK (workflow_kind IN ('daily_discovery')),
  cron_expression  text NOT NULL,
  timezone         text NOT NULL DEFAULT 'America/Chicago',
  enabled          boolean NOT NULL DEFAULT true,
  last_fired_for   timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER schedules_updated_at BEFORE UPDATE ON schedules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE workers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                text NOT NULL UNIQUE,
  token_hash          text NOT NULL UNIQUE,
  hostname            text,
  version             text,
  claude_cli_version  text,
  claude_auth_method  text,
  max_concurrency     integer NOT NULL DEFAULT 2,
  active_task_count   integer NOT NULL DEFAULT 0,
  last_heartbeat_at   timestamptz,
  started_at          timestamptz,
  revoked_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workflow_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_kind    text NOT NULL CHECK (workflow_kind IN ('daily_discovery')),
  trigger          text NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  schedule_id      uuid REFERENCES schedules (id) ON DELETE SET NULL,
  scheduled_for    timestamptz,
  idempotency_key  text NOT NULL UNIQUE,
  status           text NOT NULL DEFAULT 'running' CHECK (status IN (
                     'running', 'succeeded', 'partially_failed', 'failed', 'cancelled')),
  stage            text NOT NULL DEFAULT 'discovery' CHECK (stage IN (
                     'discovery', 'triage', 'evaluation', 'report', 'done')),
  max_tasks        integer NOT NULL CHECK (max_tasks BETWEEN 1 AND 200),
  last_progress_at timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz,
  summary          jsonb,
  error            text
);
-- At most one active run of each workflow kind: prevents pile-ups when a run
-- is slow or the worker is offline and schedules keep firing.
CREATE UNIQUE INDEX workflow_runs_one_running ON workflow_runs (workflow_kind) WHERE status = 'running';
CREATE INDEX workflow_runs_created ON workflow_runs (created_at DESC);

CREATE TABLE tasks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_run_id    uuid NOT NULL REFERENCES workflow_runs (id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN (
                       'discovery_fetch', 'recruiter_triage', 'eligibility_evaluation', 'daily_report')),
  agent_key          text REFERENCES agent_configs (agent_key),
  status             text NOT NULL DEFAULT 'queued' CHECK (status IN (
                       'queued', 'leased', 'succeeded', 'failed', 'cancelled', 'deferred')),
  priority           integer NOT NULL DEFAULT 0,
  input              jsonb NOT NULL,
  output             jsonb,
  idempotency_key    text NOT NULL UNIQUE,
  attempts           integer NOT NULL DEFAULT 0,
  max_attempts       integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  lease_worker_id    uuid REFERENCES workers (id) ON DELETE SET NULL,
  lease_token        uuid,
  lease_expires_at   timestamptz,
  not_before         timestamptz NOT NULL DEFAULT now(),
  last_error         text,
  last_error_kind    text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  finished_at        timestamptz,
  CHECK ((status = 'leased') = (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK (attempts <= max_attempts)
);
CREATE INDEX tasks_claimable ON tasks (priority DESC, created_at) WHERE status IN ('queued', 'deferred');
CREATE INDEX tasks_leased ON tasks (lease_expires_at) WHERE status = 'leased';
CREATE INDEX tasks_workflow ON tasks (workflow_run_id);
CREATE TRIGGER tasks_updated_at BEFORE UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE task_dependencies (
  task_id             uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  depends_on_task_id  uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);

-- One row per attempt at a task, agentic or deterministic.
CREATE TABLE task_executions (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id                uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  attempt                integer NOT NULL,
  worker_id              uuid REFERENCES workers (id) ON DELETE SET NULL,
  executor               text NOT NULL CHECK (executor IN ('agent', 'deterministic')),
  agent_key              text REFERENCES agent_configs (agent_key),
  model_requested        text,
  models_used            text[] NOT NULL DEFAULT '{}',
  auth_source            text,
  session_id             text,
  status                 text NOT NULL CHECK (status IN (
                           'running', 'succeeded', 'failed', 'usage_limited', 'timed_out',
                           'invalid_output', 'auth_error', 'released')),
  started_at             timestamptz NOT NULL DEFAULT now(),
  finished_at            timestamptz,
  duration_ms            integer,
  num_turns              integer,
  input_tokens           integer,
  output_tokens          integer,
  cache_read_tokens      integer,
  cache_creation_tokens  integer,
  notional_cost_usd      numeric(10, 4),
  exit_code              integer,
  error_message          text,
  result_excerpt         text,
  UNIQUE (task_id, attempt)
);
CREATE INDEX task_executions_started ON task_executions (started_at DESC);
CREATE INDEX task_executions_agent_day ON task_executions (agent_key, started_at);

ALTER TABLE job_requirements
  ADD CONSTRAINT job_requirements_execution_fk
  FOREIGN KEY (task_execution_id) REFERENCES task_executions (id) ON DELETE SET NULL;

-- Usage-limit pauses. While a block is active, claims for that scope wait
-- instead of burning attempts.
CREATE TABLE usage_blocks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope          text NOT NULL,
  message        text NOT NULL,
  blocked_until  timestamptz NOT NULL,
  task_id        uuid REFERENCES tasks (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  cleared_at     timestamptz
);
CREATE INDEX usage_blocks_active ON usage_blocks (scope, blocked_until) WHERE cleared_at IS NULL;

-- ===========================================================================
-- Triage and qualification evaluations
-- ===========================================================================

CREATE TABLE job_triage_decisions (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id                 uuid NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  task_id                uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  agent_key              text NOT NULL REFERENCES agent_configs (agent_key),
  decision               text NOT NULL CHECK (decision IN ('advance', 'reject')),
  reason                 text NOT NULL,
  interaction_load       text CHECK (interaction_load IN ('low', 'moderate', 'high', 'very_high', 'unknown')),
  health_insurance_mentioned boolean,
  class_year_gate        text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  -- A retried task re-applies its own output idempotently.
  UNIQUE (task_id, job_id)
);

CREATE TABLE job_evaluations (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id                    uuid NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  candidate_id              uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  task_id                   uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  rubric_version            text NOT NULL,
  category_key              text NOT NULL REFERENCES job_categories (key),
  verdict                   text NOT NULL CHECK (verdict IN (
                              'qualified', 'stretch', 'not_qualified', 'needs_research', 'excluded')),
  model_verdict             text NOT NULL,
  tier                      text CHECK (tier IN ('S', 'A', 'B', 'C')),
  fit_score                 integer NOT NULL CHECK (fit_score BETWEEN 0 AND 100),
  interaction_load          text NOT NULL CHECK (interaction_load IN ('low', 'moderate', 'high', 'very_high', 'unknown')),
  health_benefits           text NOT NULL CHECK (health_benefits IN ('confirmed', 'likely_verify', 'unverified', 'no')),
  stability                 text NOT NULL CHECK (stability IN ('excellent', 'good', 'moderate', 'low', 'unknown')),
  location_eligibility      text NOT NULL CHECK (location_eligibility IN (
                              'local', 'us_remote', 'light_presence_out_of_state',
                              'relocation_required', 'ineligible', 'unknown')),
  compensation_assessment   text NOT NULL CHECK (compensation_assessment IN (
                              'meets_floor', 'below_floor', 'admitted_on_confirmed_medical',
                              'unlisted', 'unknown')),
  guard_adjustments         text[] NOT NULL DEFAULT '{}',
  recommended_master_resume text,
  summary                   text NOT NULL,
  is_current                boolean NOT NULL DEFAULT true,
  created_at                timestamptz NOT NULL DEFAULT now(),
  UNIQUE (task_id, job_id)
);
CREATE UNIQUE INDEX job_evaluations_current ON job_evaluations (job_id, candidate_id) WHERE is_current;
CREATE INDEX job_evaluations_shortlist ON job_evaluations (verdict, tier) WHERE is_current;

CREATE TABLE evaluation_findings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id  uuid NOT NULL REFERENCES job_evaluations (id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN (
                   'hard_disqualifier', 'confirmed_qualification', 'transferable_qualification',
                   'preferred_met', 'preferred_missing', 'gap', 'missing_information')),
  requirement    text NOT NULL,
  evidence       text,
  ordinal        integer NOT NULL,
  UNIQUE (evaluation_id, kind, ordinal)
);

-- ===========================================================================
-- Documents and applications
-- ===========================================================================

CREATE TABLE document_versions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id       uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  job_id             uuid REFERENCES jobs (id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('master_resume', 'tailored_resume', 'cover_letter')),
  label              text NOT NULL,
  version            integer NOT NULL CHECK (version >= 1),
  content_md         text NOT NULL,
  content_sha256     text NOT NULL,
  origin             text NOT NULL CHECK (origin IN ('imported', 'agent_generated', 'human_edited')),
  task_execution_id  uuid REFERENCES task_executions (id) ON DELETE SET NULL,
  parent_version_id  uuid REFERENCES document_versions (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (candidate_id, job_id, label, version),
  UNIQUE NULLS NOT DISTINCT (candidate_id, job_id, label, content_sha256)
);

CREATE TABLE applications (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id             uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  job_id                   uuid NOT NULL REFERENCES jobs (id),
  -- Denormalized by trigger so the uniqueness rule below can see them.
  employer_id              uuid NOT NULL REFERENCES employers (id),
  normalized_title         text NOT NULL,
  status                   text NOT NULL DEFAULT 'preparing' CHECK (status IN (
                             'preparing', 'ready_for_review', 'submitted', 'interviewing',
                             'offer', 'rejected', 'withdrawn', 'closed')),
  resume_version_id        uuid REFERENCES document_versions (id) ON DELETE SET NULL,
  cover_letter_version_id  uuid REFERENCES document_versions (id) ON DELETE SET NULL,
  submitted_at             timestamptz,
  submitted_via            text CHECK (submitted_via IN ('manual', 'browser_assisted', 'email')),
  notes                    text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CHECK ((status IN ('preparing', 'ready_for_review')) OR submitted_at IS NOT NULL OR status IN ('withdrawn', 'closed')),
  UNIQUE (candidate_id, job_id)
);
-- Duplicate-application guard, enforced by the database: one live application
-- per candidate per employer per normalized title, even when the same req was
-- discovered under different locations or sources.
CREATE UNIQUE INDEX applications_no_duplicate_role
  ON applications (candidate_id, employer_id, normalized_title)
  WHERE status <> 'withdrawn';
CREATE TRIGGER applications_updated_at BEFORE UPDATE ON applications
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE FUNCTION applications_copy_job_identity() RETURNS trigger AS $$
BEGIN
  SELECT j.employer_id, j.normalized_title
    INTO NEW.employer_id, NEW.normalized_title
    FROM jobs j WHERE j.id = NEW.job_id;
  IF NEW.employer_id IS NULL THEN
    RAISE EXCEPTION 'job % does not exist', NEW.job_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER applications_job_identity BEFORE INSERT OR UPDATE OF job_id ON applications
  FOR EACH ROW EXECUTE FUNCTION applications_copy_job_identity();

CREATE TABLE application_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  event_type      text NOT NULL,
  from_status     text,
  to_status       text,
  actor           text NOT NULL,
  details         jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX application_events_app ON application_events (application_id, created_at);

CREATE TABLE submission_evidence (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN (
                    'confirmation_page', 'confirmation_email', 'screenshot', 'ats_reference', 'other')),
  uri             text,
  reference_code  text,
  notes           text,
  captured_at     timestamptz NOT NULL DEFAULT now()
);

-- ===========================================================================
-- Recruiter contacts and communications
-- ===========================================================================

CREATE TABLE recruiter_contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id  uuid REFERENCES employers (id) ON DELETE SET NULL,
  full_name    text NOT NULL,
  title        text,
  email        text,
  phone        text,
  profile_url  text,
  source       text,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX recruiter_contacts_email ON recruiter_contacts (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE communications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id      uuid REFERENCES recruiter_contacts (id) ON DELETE SET NULL,
  application_id  uuid REFERENCES applications (id) ON DELETE SET NULL,
  job_id          uuid REFERENCES jobs (id) ON DELETE SET NULL,
  channel         text NOT NULL CHECK (channel IN ('email', 'handshake', 'linkedin', 'phone', 'sms', 'other')),
  direction       text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  -- 'draft' is the only outbound state an agent may create; sending is human-only.
  status          text NOT NULL CHECK (status IN ('received', 'draft', 'approved', 'sent', 'archived')),
  subject         text,
  body            text,
  requires_reply  boolean NOT NULL DEFAULT false,
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  replied_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX communications_needs_reply ON communications (occurred_at) WHERE requires_reply AND replied_at IS NULL;

-- ===========================================================================
-- Human actions, reports, metrics, audit, settings
-- ===========================================================================

CREATE TABLE human_actions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text NOT NULL CHECK (kind IN (
                     'verify_information', 'auth_required', 'task_failed', 'review_shortlist',
                     'usage_limit', 'configuration', 'source_failing')),
  title            text NOT NULL,
  detail           text NOT NULL,
  priority         text NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal', 'low')),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  dedupe_key       text NOT NULL,
  job_id           uuid REFERENCES jobs (id) ON DELETE CASCADE,
  task_id          uuid REFERENCES tasks (id) ON DELETE SET NULL,
  workflow_run_id  uuid REFERENCES workflow_runs (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  resolution_note  text
);
CREATE UNIQUE INDEX human_actions_open_dedupe ON human_actions (dedupe_key) WHERE status = 'open';

CREATE TABLE daily_reports (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date        date NOT NULL,
  workflow_run_id    uuid NOT NULL UNIQUE REFERENCES workflow_runs (id) ON DELETE CASCADE,
  task_id            uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  headline           text NOT NULL,
  content_md         text NOT NULL,
  metrics            jsonb NOT NULL,
  model_used         text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX daily_reports_date ON daily_reports (report_date DESC);

CREATE TABLE metric_snapshots (
  snapshot_date  date NOT NULL,
  metric_key     text NOT NULL,
  value          numeric NOT NULL,
  PRIMARY KEY (snapshot_date, metric_key)
);

CREATE TABLE audit_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  actor_type   text NOT NULL CHECK (actor_type IN ('system', 'worker', 'user', 'agent')),
  actor_id     text,
  action       text NOT NULL,
  entity_type  text,
  entity_id    text,
  details      jsonb
);
CREATE INDEX audit_log_occurred ON audit_log (occurred_at DESC);
CREATE INDEX audit_log_entity ON audit_log (entity_type, entity_id);

CREATE TABLE system_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  description text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER system_settings_updated_at BEFORE UPDATE ON system_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

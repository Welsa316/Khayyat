-- Phase 3: autonomy with explicit authorization.
--
-- Sleep-tolerant leases; live submission behind a central policy engine with
-- an audited authorization trail; follow-ups with duplicate-send protection;
-- notifications; email sync state; worker health; deferrable human actions.

-- ---------------------------------------------------------------------------
-- Reliability: a lease lost to sleep or a restart is not a failure
-- ---------------------------------------------------------------------------

ALTER TABLE tasks ADD COLUMN lease_expiries integer NOT NULL DEFAULT 0;
ALTER TABLE tasks DROP CONSTRAINT tasks_kind_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_kind_check CHECK (kind IN (
  'discovery_fetch', 'recruiter_triage', 'eligibility_evaluation', 'daily_report',
  'employer_scouting', 'employer_research', 'resume_generation', 'cover_letter_generation',
  'document_qa', 'application_preparation', 'browser_preparation', 'communication_classification',
  'browser_submission', 'email_sync', 'interview_prep', 'follow_up_draft', 'weekly_review'));
-- At most one submission attempt in flight per application, whatever the code does.
CREATE UNIQUE INDEX tasks_one_live_submission ON tasks (application_id)
  WHERE kind = 'browser_submission' AND status IN ('queued', 'leased', 'deferred');

ALTER TABLE workflow_runs DROP CONSTRAINT workflow_runs_workflow_kind_check;
ALTER TABLE workflow_runs ADD CONSTRAINT workflow_runs_workflow_kind_check
  CHECK (workflow_kind IN ('daily_discovery', 'daily_briefing', 'employer_scouting', 'weekly_review'));
-- The logical date (America/Chicago) a scheduled run belongs to.
ALTER TABLE workflow_runs ADD COLUMN logical_date date;
ALTER TABLE schedules DROP CONSTRAINT schedules_workflow_kind_check;
ALTER TABLE schedules ADD CONSTRAINT schedules_workflow_kind_check
  CHECK (workflow_kind IN ('daily_discovery', 'daily_briefing', 'employer_scouting', 'pipeline_reconciliation', 'weekly_review', 'email_sync'));

ALTER TABLE workers ADD COLUMN health jsonb;
ALTER TABLE workers ADD COLUMN last_sleep_detected_at timestamptz;

-- ---------------------------------------------------------------------------
-- Autonomy policy engine
-- ---------------------------------------------------------------------------

-- Submission policy per scope. The most specific matching row wins
-- (employer, then source adapter, then the default). Unknown is review_required.
CREATE TABLE submission_policies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type     text NOT NULL CHECK (scope_type IN ('default', 'adapter', 'employer')),
  scope_value    text NOT NULL DEFAULT '',
  policy         text NOT NULL CHECK (policy IN ('review_required', 'auto_submit_permitted', 'manual_only')),
  -- auto_submit_permitted only for applications whose every answer is verified
  -- and that carry no sensitive or drafted answers.
  note           text,
  authorized_by  text,
  authorized_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope_type, scope_value),
  CHECK (policy <> 'auto_submit_permitted' OR (authorized_by IS NOT NULL AND authorized_at IS NOT NULL))
);
CREATE TRIGGER submission_policies_updated_at BEFORE UPDATE ON submission_policies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
INSERT INTO submission_policies (scope_type, scope_value, policy, note)
VALUES ('default', '', 'review_required', 'Every submission needs Walid''s approval unless a narrower policy says otherwise.');

-- Every grant or withdrawal of authority. Append-only.
CREATE TABLE authorizations (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action         text NOT NULL,
  scope          text NOT NULL,
  decision       text NOT NULL CHECK (decision IN ('granted', 'revoked', 'approved', 'rejected')),
  granted_by     text NOT NULL,
  details        jsonb,
  application_id uuid REFERENCES applications (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION authorizations_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'the authorization log is append-only' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER authorizations_no_update BEFORE UPDATE OR DELETE ON authorizations
  FOR EACH ROW EXECUTE FUNCTION authorizations_append_only();

-- A per-application approval to submit, consumed by exactly one submission.
ALTER TABLE applications ADD COLUMN submission_approved_at timestamptz;
ALTER TABLE applications ADD COLUMN submission_approved_by text;
ALTER TABLE applications ADD COLUMN submission_result jsonb;
ALTER TABLE applications ADD COLUMN last_verified_external_state jsonb;
ALTER TABLE applications ADD COLUMN interview_prep_document_id uuid REFERENCES document_versions (id) ON DELETE SET NULL;

ALTER TABLE submission_evidence DROP CONSTRAINT submission_evidence_kind_check;
ALTER TABLE submission_evidence ADD CONSTRAINT submission_evidence_kind_check CHECK (kind IN (
  'confirmation_page', 'confirmation_email', 'screenshot', 'ats_reference', 'ats_receipt', 'application_history', 'other'));
ALTER TABLE submission_evidence ADD COLUMN verification_method text;
ALTER TABLE submission_evidence ADD COLUMN source text;

-- ---------------------------------------------------------------------------
-- Human actions: grouping, deadlines, deferral
-- ---------------------------------------------------------------------------

ALTER TABLE human_actions DROP CONSTRAINT human_actions_kind_check;
ALTER TABLE human_actions ADD CONSTRAINT human_actions_kind_check CHECK (kind IN (
  'verify_information', 'auth_required', 'task_failed', 'review_shortlist', 'usage_limit', 'configuration',
  'source_failing', 'captcha', 'mfa', 'sign_in_required', 'account_creation', 'legal_attestation',
  'unknown_question', 'sensitive_answer', 'unsupported_form', 'browser_permission',
  'final_submission_approval', 'document_qa_failed', 'communication_review',
  'interview_scheduling', 'submission_verification', 'follow_up_approval', 'security_concern', 'system_health'));
ALTER TABLE human_actions ADD COLUMN deadline_at timestamptz;
ALTER TABLE human_actions ADD COLUMN deferred_until timestamptz;

-- ---------------------------------------------------------------------------
-- Communications: email sync, matching, follow-ups
-- ---------------------------------------------------------------------------

ALTER TABLE communications ADD COLUMN thread_id text;
ALTER TABLE communications ADD COLUMN match_method text;
ALTER TABLE communications ADD COLUMN injection_flags text[] NOT NULL DEFAULT '{}';
ALTER TABLE communications DROP CONSTRAINT communications_source_check;
ALTER TABLE communications ADD CONSTRAINT communications_source_check
  CHECK (source IN ('manual_import', 'gmail_api', 'agent_draft'));
CREATE INDEX communications_thread ON communications (thread_id) WHERE thread_id IS NOT NULL;

CREATE TABLE email_sync_state (
  id                integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  provider          text NOT NULL DEFAULT 'gmail',
  connected         boolean NOT NULL DEFAULT false,
  last_synced_at    timestamptz,
  last_history_note text,
  last_error        text,
  messages_seen     integer NOT NULL DEFAULT 0
);
INSERT INTO email_sync_state (id) VALUES (1);

CREATE TABLE follow_ups (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id   uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  category         text NOT NULL CHECK (category IN (
                     'status_inquiry', 'recruiter_reply', 'interview_availability', 'information_response',
                     'thank_you', 'agreed_date_follow_up')),
  due_on           date NOT NULL,
  status           text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'drafted', 'approved', 'sent', 'skipped', 'cancelled')),
  communication_id uuid REFERENCES communications (id) ON DELETE SET NULL,
  reason           text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- One follow-up of a kind per application per day, whatever runs twice.
  UNIQUE (application_id, category, due_on)
);
CREATE TRIGGER follow_ups_updated_at BEFORE UPDATE ON follow_ups FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE applications ADD COLUMN do_not_contact boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- Notifications and reports
-- ---------------------------------------------------------------------------

CREATE TABLE notifications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL,
  priority      text NOT NULL CHECK (priority IN ('urgent', 'high', 'normal')),
  title         text NOT NULL,
  body          text NOT NULL,
  link          text,
  dedupe_key    text NOT NULL UNIQUE,
  delivered_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE weekly_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start       date NOT NULL UNIQUE,
  workflow_run_id  uuid REFERENCES workflow_runs (id) ON DELETE SET NULL,
  headline         text NOT NULL,
  content_md       text NOT NULL,
  metrics          jsonb NOT NULL,
  recommendations  jsonb NOT NULL DEFAULT '[]',
  model_used       text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Settings and schedules
-- ---------------------------------------------------------------------------

INSERT INTO system_settings (key, value, description) VALUES
  ('rollout_stage', '"A"', 'A shadow (no submissions) · B supervised (per-application approval) · C allowlisted automation · D routine'),
  ('follow_up_mode', '"approval_required"', 'draft_only | approval_required | preauthorized (sending needs a connected email provider)'),
  ('status_inquiry_after_days', '10', 'Days after a verified submission with no reply before a status inquiry is drafted'),
  ('max_follow_ups_per_application', '2', 'Follow-ups drafted per application, ever'),
  ('max_lease_expiries', '5', 'Lost leases (sleep, crash, restart) tolerated per task before it fails'),
  ('min_sample_for_rates', '10', 'Below this many outcomes, rates are reported as counts only')
ON CONFLICT (key) DO NOTHING;

INSERT INTO schedules (key, label, workflow_kind, cron_expression, timezone) VALUES
  ('weekly-review', 'Weekly strategy review', 'weekly_review', '0 18 * * 0', 'America/Chicago'),
  ('email-sync', 'Recruiting inbox check', 'email_sync', '*/30 6-22 * * *', 'America/Chicago')
ON CONFLICT (key) DO NOTHING;

-- The Phase 2 analyst stub now runs the weekly review.
UPDATE agent_configs SET enabled = true WHERE agent_key = 'performance_analyst';

-- Walid confirmed an uncertain submission was not received: it may be prepared again.
INSERT INTO application_transitions (from_status, to_status) VALUES ('submission_unverified', 'ready_for_submission') ON CONFLICT DO NOTHING;

ALTER TABLE document_versions DROP CONSTRAINT document_versions_kind_check;
ALTER TABLE document_versions ADD CONSTRAINT document_versions_kind_check CHECK (kind IN (
  'master_resume', 'tailored_resume', 'cover_letter', 'screening_answers', 'recruiter_intro', 'interview_prep'));

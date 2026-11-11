-- Phase 2: the recruitment production line.
--
-- Applications get a durable, database-enforced lifecycle; pipeline tasks hang
-- off applications instead of workflow runs, so each job advances (or fails)
-- on its own. Adds the 100-point qualification score, the verified candidate
-- fact store with a changelog, versioned document files with QA reviews,
-- employer research, the employer watchlist, communication classification and
-- resumable human actions.

-- ---------------------------------------------------------------------------
-- Tasks: pipeline work belongs to an application, not a run
-- ---------------------------------------------------------------------------

ALTER TABLE tasks ALTER COLUMN workflow_run_id DROP NOT NULL;
ALTER TABLE tasks ADD COLUMN application_id uuid;
ALTER TABLE tasks ADD COLUMN model_override text;
ALTER TABLE tasks DROP CONSTRAINT tasks_kind_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_kind_check CHECK (kind IN (
  'discovery_fetch', 'recruiter_triage', 'eligibility_evaluation', 'daily_report',
  'employer_scouting', 'employer_research', 'resume_generation', 'cover_letter_generation',
  'document_qa', 'application_preparation', 'browser_preparation', 'communication_classification'));
CREATE INDEX tasks_application ON tasks (application_id) WHERE application_id IS NOT NULL;

ALTER TABLE workflow_runs DROP CONSTRAINT workflow_runs_workflow_kind_check;
ALTER TABLE workflow_runs ADD CONSTRAINT workflow_runs_workflow_kind_check
  CHECK (workflow_kind IN ('daily_discovery', 'daily_briefing', 'employer_scouting'));
ALTER TABLE schedules DROP CONSTRAINT schedules_workflow_kind_check;
ALTER TABLE schedules ADD CONSTRAINT schedules_workflow_kind_check
  CHECK (workflow_kind IN ('daily_discovery', 'daily_briefing', 'employer_scouting', 'pipeline_reconciliation'));

-- ---------------------------------------------------------------------------
-- Jobs: the requirement facts every opportunity must carry
-- ---------------------------------------------------------------------------

ALTER TABLE jobs ADD COLUMN experience_years_required numeric(4, 1);
ALTER TABLE jobs ADD COLUMN education_required text;
ALTER TABLE jobs ADD COLUMN certifications_required text[] NOT NULL DEFAULT '{}';
ALTER TABLE jobs ADD COLUMN technologies text[] NOT NULL DEFAULT '{}';
ALTER TABLE jobs ADD COLUMN application_url text;
-- Fixture jobs (the local mock employer) never count toward caps or metrics.
ALTER TABLE jobs ADD COLUMN is_test boolean NOT NULL DEFAULT false;

ALTER TABLE job_triage_decisions ADD COLUMN confidence text CHECK (confidence IN ('high', 'medium', 'low'));
ALTER TABLE job_triage_decisions ADD COLUMN escalated boolean NOT NULL DEFAULT false;
ALTER TABLE job_triage_decisions ADD COLUMN model_used text;

-- ---------------------------------------------------------------------------
-- Discovery sources: more adapters, reliability counters
-- ---------------------------------------------------------------------------

ALTER TABLE discovery_sources DROP CONSTRAINT discovery_sources_adapter_check;
ALTER TABLE discovery_sources ADD CONSTRAINT discovery_sources_adapter_check
  CHECK (adapter IN ('greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'jsonld'));
ALTER TABLE discovery_sources ADD COLUMN fetch_count integer NOT NULL DEFAULT 0;
ALTER TABLE discovery_sources ADD COLUMN success_count integer NOT NULL DEFAULT 0;
ALTER TABLE discovery_sources ADD COLUMN last_success_at timestamptz;

-- ---------------------------------------------------------------------------
-- Employer watchlist (editable in the dashboard; recruiters may propose)
-- ---------------------------------------------------------------------------

CREATE TABLE employer_watchlist (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_name         text NOT NULL,
  normalized_name       text NOT NULL UNIQUE,
  careers_url           text,
  website               text,
  sector                text NOT NULL DEFAULT 'other' CHECK (sector IN (
                          'healthcare', 'university', 'msp', 'software', 'engineering', 'logistics',
                          'government_contractor', 'government', 'regional_employer', 'remote_friendly', 'other')),
  category_hints        text[] NOT NULL DEFAULT '{}',
  region                text,
  reason                text,
  origin                text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'recruiter_suggested', 'seed')),
  suggested_by_agent    text,
  status                text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'active', 'paused', 'unsupported', 'rejected')),
  detected_adapter      text,
  detected_board_token  text,
  discovery_source_id   uuid REFERENCES discovery_sources (id) ON DELETE SET NULL,
  last_checked_at       timestamptz,
  check_note            text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER employer_watchlist_updated_at BEFORE UPDATE ON employer_watchlist
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Qualification score (configurable 100-point heuristic) and routing
-- ---------------------------------------------------------------------------

ALTER TABLE job_evaluations ADD COLUMN qualification_score integer CHECK (qualification_score BETWEEN 0 AND 100);
ALTER TABLE job_evaluations ADD COLUMN score_breakdown jsonb;
ALTER TABLE job_evaluations ADD COLUMN routing text CHECK (routing IN ('priority', 'secondary', 'archive', 'rejected'));
ALTER TABLE job_evaluations ADD COLUMN requirement_assessments jsonb NOT NULL DEFAULT '[]';
ALTER TABLE job_evaluations ADD COLUMN employer_legitimacy text CHECK (employer_legitimacy IN ('verified', 'likely', 'unclear', 'concerns'));
ALTER TABLE job_evaluations ADD COLUMN credibility text;

ALTER TABLE evaluation_findings DROP CONSTRAINT evaluation_findings_kind_check;
ALTER TABLE evaluation_findings ADD CONSTRAINT evaluation_findings_kind_check CHECK (kind IN (
  'hard_disqualifier', 'confirmed_qualification', 'transferable_qualification', 'preferred_met',
  'preferred_missing', 'gap', 'missing_information', 'partial_match', 'unverified_requirement'));

ALTER TABLE job_categories ADD COLUMN preferred_annual_target numeric(10, 2);
ALTER TABLE job_categories ADD COLUMN flexible_annual_minimum numeric(10, 2);
ALTER TABLE job_categories ADD COLUMN flexible_minimum_requires_benefits boolean NOT NULL DEFAULT true;
ALTER TABLE job_categories ADD COLUMN search_regions text[] NOT NULL DEFAULT '{}';
UPDATE job_categories SET preferred_annual_target = 60000, flexible_annual_minimum = 48000;
UPDATE job_categories SET search_regions = ARRAY['Kenner', 'Metairie', 'Elmwood', 'Harahan', 'New Orleans', 'River Ridge', 'Jefferson', 'Gretna', 'Chalmette', 'Destrehan', 'Luling', 'LaPlace']
 WHERE key = 'local_employment';

-- ---------------------------------------------------------------------------
-- Candidate truth system: verified facts, changelog, profile versions
-- ---------------------------------------------------------------------------

CREATE TABLE candidate_facts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id     uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  -- Stable, human-readable key (e.g. project.rewardsdesk.claim.2) that
  -- generated documents cite for every claim they make.
  fact_key         text NOT NULL,
  category         text NOT NULL CHECK (category IN (
                     'contact', 'education', 'employment', 'client_project', 'personal_project',
                     'collaborative_project', 'skill', 'certification', 'accomplishment',
                     'work_authorization', 'preference', 'other')),
  subject          text,
  statement        text NOT NULL,
  -- confirmed: stated in the truth file or verified by Walid.
  -- inferred: a description derived from confirmed facts; never cited as fact.
  -- unverified: recorded but not confirmed; documents must not use it.
  status           text NOT NULL CHECK (status IN ('confirmed', 'inferred', 'unverified')),
  evidence_labels  text[] NOT NULL DEFAULT '{}',
  source           text NOT NULL CHECK (source IN ('truth_file', 'master_resume', 'application_preferences', 'dashboard')),
  resume_safe      boolean NOT NULL DEFAULT true,
  -- A prohibited claim: documents must never assert it.
  prohibited       boolean NOT NULL DEFAULT false,
  period_text      text,
  sort_order       integer NOT NULL DEFAULT 0,
  human_edited     boolean NOT NULL DEFAULT false,
  verified_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, fact_key)
);
CREATE TRIGGER candidate_facts_updated_at BEFORE UPDATE ON candidate_facts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE candidate_fact_changes (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  candidate_id  uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  fact_key      text NOT NULL,
  change_type   text NOT NULL CHECK (change_type IN ('created', 'updated', 'verified', 'unverified', 'deleted', 'imported')),
  before        jsonb,
  after         jsonb,
  actor         text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX candidate_fact_changes_recent ON candidate_fact_changes (candidate_id, created_at DESC);

CREATE TABLE candidate_profile_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  uuid NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  version       integer NOT NULL CHECK (version >= 1),
  facts_sha256  text NOT NULL,
  fact_count    integer NOT NULL,
  reason        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, version),
  UNIQUE (candidate_id, facts_sha256)
);

-- ---------------------------------------------------------------------------
-- Applications: the 21-state lifecycle, enforced by the database
-- ---------------------------------------------------------------------------

ALTER TABLE applications DROP CONSTRAINT applications_check;
ALTER TABLE applications DROP CONSTRAINT applications_status_check;
ALTER TABLE applications DROP CONSTRAINT applications_submitted_via_check;
UPDATE applications SET status = CASE status
  WHEN 'preparing' THEN 'qualified' WHEN 'ready_for_review' THEN 'ready_for_submission'
  WHEN 'interviewing' THEN 'interview_requested' WHEN 'offer' THEN 'offer_received'
  WHEN 'rejected' THEN 'rejected_by_employer' WHEN 'closed' THEN 'withdrawn' ELSE status END;
ALTER TABLE applications ALTER COLUMN status SET DEFAULT 'qualified';
ALTER TABLE applications ADD CONSTRAINT applications_status_check CHECK (status IN (
  'discovered', 'evaluating', 'qualified', 'rejected', 'researching', 'generating_documents', 'qa_pending',
  'documents_ready', 'queued_for_application', 'preparing_application', 'needs_human_action',
  'ready_for_submission', 'submitting', 'submitted', 'submission_unverified', 'failed', 'withdrawn',
  'employer_responded', 'interview_requested', 'rejected_by_employer', 'offer_received'));
ALTER TABLE applications ADD CONSTRAINT applications_submitted_needs_time CHECK (
  status NOT IN ('submitted', 'submission_unverified', 'employer_responded', 'interview_requested',
                 'rejected_by_employer', 'offer_received') OR submitted_at IS NOT NULL);
ALTER TABLE applications ADD CONSTRAINT applications_submitted_via_check
  CHECK (submitted_via IN ('manual', 'browser_assisted', 'email', 'mock_ats'));
ALTER TABLE applications ADD COLUMN evaluation_id uuid REFERENCES job_evaluations (id) ON DELETE SET NULL;
ALTER TABLE applications ADD COLUMN routing text CHECK (routing IN ('priority', 'secondary', 'manual'));
ALTER TABLE applications ADD COLUMN qualification_score integer;
ALTER TABLE applications ADD COLUMN application_url text;
ALTER TABLE applications ADD COLUMN lane text CHECK (lane IN ('automated', 'browser', 'human'));
ALTER TABLE applications ADD COLUMN blocked_reason text;
ALTER TABLE applications ADD COLUMN last_completed_step text;
ALTER TABLE applications ADD COLUMN document_revisions integer NOT NULL DEFAULT 0;
ALTER TABLE applications ADD COLUMN browser_prep_approved_at timestamptz;
ALTER TABLE applications ADD COLUMN form_plan jsonb;
ALTER TABLE applications ADD COLUMN browser_result jsonb;
ALTER TABLE applications ADD COLUMN research_id uuid;
ALTER TABLE applications ADD COLUMN failure_count integer NOT NULL DEFAULT 0;
ALTER TABLE applications ADD COLUMN last_error text;
ALTER TABLE applications ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE applications ADD COLUMN is_test boolean NOT NULL DEFAULT false;
-- Whoever starts a submission must take this key first; a second attempt with
-- the same key is a duplicate and is refused by the unique index.
ALTER TABLE applications ADD COLUMN submission_key text UNIQUE;
ALTER TABLE tasks ADD CONSTRAINT tasks_application_fk FOREIGN KEY (application_id) REFERENCES applications (id) ON DELETE CASCADE;

CREATE TABLE application_transitions (
  from_status  text NOT NULL,
  to_status    text NOT NULL,
  PRIMARY KEY (from_status, to_status)
);
INSERT INTO application_transitions (from_status, to_status) VALUES
  ('discovered', 'evaluating'),
  ('discovered', 'withdrawn'),
  ('evaluating', 'qualified'),
  ('evaluating', 'rejected'),
  ('qualified', 'researching'),
  ('qualified', 'rejected'),
  ('qualified', 'withdrawn'),
  ('researching', 'generating_documents'),
  ('researching', 'needs_human_action'),
  ('researching', 'failed'),
  ('researching', 'withdrawn'),
  ('generating_documents', 'qa_pending'),
  ('generating_documents', 'needs_human_action'),
  ('generating_documents', 'failed'),
  ('generating_documents', 'withdrawn'),
  ('qa_pending', 'documents_ready'),
  ('qa_pending', 'generating_documents'),
  ('qa_pending', 'needs_human_action'),
  ('qa_pending', 'failed'),
  ('qa_pending', 'withdrawn'),
  ('documents_ready', 'queued_for_application'),
  ('documents_ready', 'generating_documents'),
  ('documents_ready', 'withdrawn'),
  ('queued_for_application', 'preparing_application'),
  ('queued_for_application', 'needs_human_action'),
  ('queued_for_application', 'withdrawn'),
  ('preparing_application', 'ready_for_submission'),
  ('preparing_application', 'needs_human_action'),
  ('preparing_application', 'failed'),
  ('preparing_application', 'withdrawn'),
  ('needs_human_action', 'researching'),
  ('needs_human_action', 'generating_documents'),
  ('needs_human_action', 'qa_pending'),
  ('needs_human_action', 'documents_ready'),
  ('needs_human_action', 'queued_for_application'),
  ('needs_human_action', 'preparing_application'),
  ('needs_human_action', 'ready_for_submission'),
  ('needs_human_action', 'failed'),
  ('needs_human_action', 'withdrawn'),
  ('ready_for_submission', 'submitting'),
  ('ready_for_submission', 'preparing_application'),
  ('ready_for_submission', 'needs_human_action'),
  ('ready_for_submission', 'withdrawn'),
  ('submitting', 'submitted'),
  ('submitting', 'submission_unverified'),
  ('submitting', 'failed'),
  ('submitting', 'needs_human_action'),
  ('submitted', 'employer_responded'),
  ('submitted', 'interview_requested'),
  ('submitted', 'rejected_by_employer'),
  ('submitted', 'offer_received'),
  ('submitted', 'withdrawn'),
  ('submission_unverified', 'submitted'),
  ('submission_unverified', 'withdrawn'),
  ('failed', 'qualified'),
  ('failed', 'researching'),
  ('failed', 'generating_documents'),
  ('failed', 'queued_for_application'),
  ('failed', 'preparing_application'),
  ('failed', 'withdrawn'),
  ('employer_responded', 'interview_requested'),
  ('employer_responded', 'rejected_by_employer'),
  ('employer_responded', 'offer_received'),
  ('employer_responded', 'withdrawn'),
  ('interview_requested', 'employer_responded'),
  ('interview_requested', 'offer_received'),
  ('interview_requested', 'rejected_by_employer'),
  ('interview_requested', 'withdrawn'),
  ('offer_received', 'withdrawn');

CREATE OR REPLACE FUNCTION applications_enforce_lifecycle() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('discovered', 'evaluating', 'qualified') THEN
      RAISE EXCEPTION 'an application must start as discovered, evaluating or qualified, not %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT EXISTS (SELECT 1 FROM application_transitions WHERE from_status = OLD.status AND to_status = NEW.status) THEN
      RAISE EXCEPTION 'illegal application transition % -> %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    -- Completing a form is not a submission, and clicking Submit is not a
    -- confirmed one: 'submitted' needs stored verification evidence.
    IF NEW.status = 'submitted' AND NOT EXISTS (SELECT 1 FROM submission_evidence WHERE application_id = NEW.id) THEN
      RAISE EXCEPTION 'application % cannot be marked submitted without verification evidence', NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.status_changed_at := now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER applications_lifecycle BEFORE INSERT OR UPDATE OF status ON applications
  FOR EACH ROW EXECUTE FUNCTION applications_enforce_lifecycle();

ALTER TABLE submission_evidence DROP CONSTRAINT submission_evidence_kind_check;
ALTER TABLE submission_evidence ADD CONSTRAINT submission_evidence_kind_check CHECK (kind IN (
  'confirmation_page', 'confirmation_email', 'screenshot', 'ats_reference', 'ats_receipt', 'other'));
ALTER TABLE submission_evidence ADD COLUMN recorded_by text NOT NULL DEFAULT 'human';
ALTER TABLE submission_evidence ADD COLUMN file_bytes bytea;
ALTER TABLE submission_evidence ADD COLUMN file_mime text;

-- ---------------------------------------------------------------------------
-- Employer research (cached per employer)
-- ---------------------------------------------------------------------------

CREATE TABLE employer_research (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id               uuid NOT NULL REFERENCES employers (id) ON DELETE CASCADE,
  task_id                   uuid REFERENCES tasks (id) ON DELETE SET NULL,
  summary                   text NOT NULL,
  industry                  text,
  size_estimate             text,
  legitimacy                text NOT NULL CHECK (legitimacy IN ('verified', 'likely', 'unclear', 'concerns')),
  legitimacy_signals        text[] NOT NULL DEFAULT '{}',
  stability_signals         text[] NOT NULL DEFAULT '{}',
  benefits_notes            text,
  application_process_notes text,
  talking_points            text[] NOT NULL DEFAULT '{}',
  red_flags                 text[] NOT NULL DEFAULT '{}',
  sources                   jsonb NOT NULL DEFAULT '[]',
  model_used                text,
  researched_at             timestamptz NOT NULL DEFAULT now(),
  expires_at                timestamptz NOT NULL
);
CREATE INDEX employer_research_current ON employer_research (employer_id, researched_at DESC);
ALTER TABLE applications ADD CONSTRAINT applications_research_fk FOREIGN KEY (research_id) REFERENCES employer_research (id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- Documents: versions, files and QA
-- ---------------------------------------------------------------------------

ALTER TABLE document_versions DROP CONSTRAINT document_versions_kind_check;
ALTER TABLE document_versions ADD CONSTRAINT document_versions_kind_check CHECK (kind IN (
  'master_resume', 'tailored_resume', 'cover_letter', 'screening_answers', 'recruiter_intro'));
ALTER TABLE document_versions ADD COLUMN application_id uuid REFERENCES applications (id) ON DELETE CASCADE;
ALTER TABLE document_versions ADD COLUMN structured_content jsonb;
ALTER TABLE document_versions ADD COLUMN producing_agent text;
ALTER TABLE document_versions ADD COLUMN model_used text;
ALTER TABLE document_versions ADD COLUMN profile_version_id uuid REFERENCES candidate_profile_versions (id) ON DELETE SET NULL;
ALTER TABLE document_versions ADD COLUMN qa_status text NOT NULL DEFAULT 'not_applicable'
  CHECK (qa_status IN ('pending', 'passed', 'failed', 'not_applicable', 'superseded'));
ALTER TABLE document_versions ADD COLUMN storage_location text;
ALTER TABLE document_versions ADD COLUMN page_count integer;
ALTER TABLE document_versions ADD COLUMN extracted_text text;
ALTER TABLE document_versions ADD COLUMN revision_feedback text;
CREATE INDEX document_versions_application ON document_versions (application_id, kind, version DESC);

CREATE TABLE document_files (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_version_id  uuid NOT NULL REFERENCES document_versions (id) ON DELETE CASCADE,
  format               text NOT NULL CHECK (format IN ('pdf', 'html')),
  mime                 text NOT NULL,
  bytes                bytea NOT NULL,
  sha256               text NOT NULL,
  size_bytes           integer NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_version_id, format)
);

CREATE TABLE document_qa_reviews (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id         uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  task_id                uuid REFERENCES tasks (id) ON DELETE SET NULL,
  revision               integer NOT NULL,
  verdict                text NOT NULL CHECK (verdict IN ('passed', 'failed')),
  deterministic_findings jsonb NOT NULL DEFAULT '[]',
  model_findings         jsonb NOT NULL DEFAULT '[]',
  reviewer_model         text,
  document_ids           uuid[] NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_qa_reviews_application ON document_qa_reviews (application_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Human actions: resumable interruptions
-- ---------------------------------------------------------------------------

ALTER TABLE human_actions DROP CONSTRAINT human_actions_kind_check;
ALTER TABLE human_actions ADD CONSTRAINT human_actions_kind_check CHECK (kind IN (
  'verify_information', 'auth_required', 'task_failed', 'review_shortlist', 'usage_limit', 'configuration',
  'source_failing', 'captcha', 'mfa', 'sign_in_required', 'account_creation', 'legal_attestation',
  'unknown_question', 'sensitive_answer', 'unsupported_form', 'browser_permission',
  'final_submission_approval', 'document_qa_failed', 'communication_review'));
ALTER TABLE human_actions ADD COLUMN application_id uuid REFERENCES applications (id) ON DELETE CASCADE;
ALTER TABLE human_actions ADD COLUMN application_url text;
ALTER TABLE human_actions ADD COLUMN last_completed_step text;
ALTER TABLE human_actions ADD COLUMN required_action text;
ALTER TABLE human_actions ADD COLUMN resume_instructions text;
-- Where the application goes when Walid marks this action done.
ALTER TABLE human_actions ADD COLUMN resume_to_status text;
ALTER TABLE human_actions ADD COLUMN document_ids uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX human_actions_application ON human_actions (application_id) WHERE application_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Communications: classification foundation (nothing is ever sent)
-- ---------------------------------------------------------------------------

ALTER TABLE communications ADD COLUMN external_id text;
ALTER TABLE communications ADD COLUMN from_address text;
ALTER TABLE communications ADD COLUMN to_address text;
ALTER TABLE communications ADD COLUMN source text NOT NULL DEFAULT 'manual_import'
  CHECK (source IN ('manual_import', 'gmail_api', 'agent_draft'));
ALTER TABLE communications ADD COLUMN classification text NOT NULL DEFAULT 'unclassified' CHECK (classification IN (
  'interview_invitation', 'positive_response', 'rejection', 'information_request', 'application_confirmation',
  'job_alert', 'recruiter_outreach', 'unrelated', 'unclassified'));
ALTER TABLE communications ADD COLUMN classification_confidence numeric(3, 2);
ALTER TABLE communications ADD COLUMN classified_by_model text;
ALTER TABLE communications ADD COLUMN classified_at timestamptz;
ALTER TABLE communications ADD COLUMN suggested_status text;
ALTER TABLE communications ADD COLUMN extracted jsonb;
ALTER TABLE communications ADD COLUMN in_reply_to_id uuid REFERENCES communications (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX communications_external ON communications (external_id) WHERE external_id IS NOT NULL;
-- Agents may create drafts only; 'sent' is reachable by a human alone, and the
-- API has no path that sends.
CREATE OR REPLACE FUNCTION communications_no_agent_send() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'sent' AND NEW.source = 'agent_draft' AND NEW.direction = 'outbound' THEN
    RAISE EXCEPTION 'agent drafts cannot be marked sent' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER communications_no_agent_send BEFORE INSERT OR UPDATE OF status ON communications
  FOR EACH ROW EXECUTE FUNCTION communications_no_agent_send();

-- ---------------------------------------------------------------------------
-- Settings and schedules for the production line
-- ---------------------------------------------------------------------------

INSERT INTO system_settings (key, value, description) VALUES
  ('max_new_applications_per_day', '3', 'New applications the pipeline may open per day (each costs Opus usage for the resume and QA)'),
  ('max_active_applications', '12', 'Applications allowed in preparation at once'),
  ('max_document_revisions', '2', 'QA-driven regenerations before a package goes to the human queue'),
  ('score_priority_threshold', '85', 'Qualification score at or above which a job is a priority application'),
  ('score_secondary_threshold', '70', 'Qualification score at or above which a job is a secondary application'),
  ('score_weight_hard_qualifications', '25', 'Points for mandatory requirements'),
  ('score_weight_skill_alignment', '20', 'Points for skill alignment'),
  ('score_weight_location', '20', 'Points for location eligibility'),
  ('score_weight_compensation', '20', 'Points for compensation'),
  ('score_weight_opportunity_quality', '15', 'Points for opportunity quality'),
  ('research_cache_days', '30', 'Days an employer research brief is reused before refreshing'),
  ('browser_prep_requires_approval', 'true', 'Browser preparation on a real employer site needs Walid''s approval per application'),
  ('cover_letter_mode', '"when_useful"', 'always | when_useful | never'),
  ('allow_fable_unattended', 'false', 'Allow unattended Fable runs (Claude Code bills Fable overflow to usage credits without asking in -p mode)')
ON CONFLICT (key) DO NOTHING;

UPDATE schedules SET cron_expression = '0 6 * * *', label = 'Discovery, triage and eligibility audit' WHERE key = 'daily-discovery';
INSERT INTO schedules (key, label, workflow_kind, cron_expression, timezone) VALUES
  ('pipeline-reconciliation', 'Pipeline reconciliation', 'pipeline_reconciliation', '30 8 * * *', 'America/Chicago'),
  ('daily-briefing', 'Daily operational briefing', 'daily_briefing', '0 9 * * *', 'America/Chicago'),
  ('employer-scouting', 'Weekly employer scouting', 'employer_scouting', '30 5 * * 1', 'America/Chicago')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Agents: the Phase 1 stubs become working agents under new keys
-- ---------------------------------------------------------------------------

DELETE FROM agent_configs
 WHERE agent_key IN ('resume_tailor', 'cover_letter_writer', 'application_preparer', 'recruiter_communications', 'analytics_analyst')
   AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.agent_key = agent_configs.agent_key);
-- Seeded disabled in Phase 1 as a stub; it now has a task queue.
UPDATE agent_configs SET enabled = true WHERE agent_key = 'employer_researcher';

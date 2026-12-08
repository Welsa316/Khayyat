-- Reliability: classify why an attempt ended, keep interruptions out of
-- limits and failure figures, and bound every kind of retry.
--
-- Failure classes:
--   infrastructure  the run was cut off (sleep, restart, crash, lost lease)
--   subscription    usage limit or Claude authentication
--   model           the model run failed or timed out
--   validation      output failed the schema or the API's own checks
--   task            the work itself could not be done (bad input, config)

ALTER TABLE task_executions DROP CONSTRAINT task_executions_status_check;
ALTER TABLE task_executions ADD CONSTRAINT task_executions_status_check CHECK (status IN (
  'running', 'succeeded', 'failed', 'usage_limited', 'timed_out', 'invalid_output', 'auth_error',
  'released', 'interrupted', 'cancelled'));

ALTER TABLE task_executions ADD COLUMN failure_class text
  CHECK (failure_class IN ('infrastructure', 'subscription', 'model', 'validation', 'task'));
ALTER TABLE tasks ADD COLUMN last_failure_class text
  CHECK (last_failure_class IN ('infrastructure', 'subscription', 'model', 'validation', 'task'));
-- Usage-limit and auth pauses refund the attempt; this caps how often.
ALTER TABLE tasks ADD COLUMN deferrals integer NOT NULL DEFAULT 0;

INSERT INTO system_settings (key, value, description) VALUES
  ('max_deferrals', '12', 'Usage-limit or authentication pauses tolerated per task before it fails')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Reclassify history. Every lost lease was recorded as a failed attempt;
-- it was an interruption. The original error message is kept as written.
-- ---------------------------------------------------------------------------

WITH fixed AS (
  UPDATE task_executions
     SET status = 'interrupted', failure_class = 'infrastructure'
   WHERE status = 'failed'
     AND (error_message LIKE 'Lease expired:%' OR error_message = 'Worker restarted while holding this task.')
  RETURNING id
)
INSERT INTO audit_log (actor_type, action, entity_type, details)
SELECT 'system', 'migration.reclassify_interruptions', 'task_execution',
       jsonb_build_object('reclassified', count(*), 'from', 'failed', 'to', 'interrupted')
  FROM fixed;

UPDATE task_executions SET status = 'cancelled' WHERE status = 'failed' AND error_message = 'Cancelled: workflow stalled';

UPDATE task_executions SET failure_class = CASE
    WHEN status IN ('usage_limited', 'auth_error') THEN 'subscription'
    WHEN status = 'invalid_output' THEN 'validation'
    WHEN status = 'timed_out' THEN 'model'
    WHEN status = 'released' THEN 'infrastructure'
    WHEN status = 'failed' AND error_message LIKE 'Worker error:%' THEN 'infrastructure'
    WHEN status = 'failed' AND (error_message LIKE 'Could not prepare task input:%' OR error_message LIKE 'Refused:%') THEN 'task'
    WHEN status = 'failed' AND executor = 'agent' THEN 'model'
    WHEN status = 'failed' THEN 'task'
  END
 WHERE failure_class IS NULL AND status NOT IN ('running', 'succeeded', 'cancelled');

UPDATE tasks SET last_failure_class = 'infrastructure' WHERE last_error_kind = 'lease_expired';

-- ---------------------------------------------------------------------------
-- Resolve the open "worker repeatedly lost the task" notices. The rows stay,
-- marked resolved with the reason; the tasks keep their failed status.
-- ---------------------------------------------------------------------------

WITH resolved AS (
  UPDATE human_actions h
     SET status = 'resolved', resolved_at = now(),
         resolution_note = 'Resolved by migration 006: the attempts were interrupted by the Mac sleeping, not failed. Later scheduled runs replaced this work.'
   WHERE h.status = 'open' AND h.kind = 'task_failed'
     AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = h.task_id AND t.last_error_kind = 'lease_expired')
  RETURNING h.id
)
INSERT INTO audit_log (actor_type, action, entity_type, details)
SELECT 'system', 'migration.resolve_interruption_notices', 'human_action',
       jsonb_build_object('resolved', count(*), 'ids', COALESCE(jsonb_agg(id), '[]'::jsonb))
  FROM resolved;

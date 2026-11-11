-- Fix: a task released on shutdown or deferred by a usage limit gets its
-- attempt refunded, so its next claim reuses the same attempt number — which
-- collided with UNIQUE (task_id, attempt) and made the task unclaimable.
--
-- Executions now carry their own per-task sequence (unique); `attempt` keeps
-- counting attempts but is no longer unique. Each leased task points at the
-- execution row of its current lease, so results update exactly that row.

ALTER TABLE task_executions DROP CONSTRAINT task_executions_task_id_attempt_key;

ALTER TABLE task_executions ADD COLUMN sequence integer;
UPDATE task_executions x
   SET sequence = s.n
  FROM (SELECT id, row_number() OVER (PARTITION BY task_id ORDER BY started_at, id) AS n FROM task_executions) s
 WHERE s.id = x.id;
ALTER TABLE task_executions ALTER COLUMN sequence SET NOT NULL;
ALTER TABLE task_executions ADD CONSTRAINT task_executions_task_sequence UNIQUE (task_id, sequence);

-- A task has at most one execution in flight.
CREATE UNIQUE INDEX task_executions_one_running ON task_executions (task_id) WHERE status = 'running';

ALTER TABLE tasks ADD COLUMN lease_execution_id uuid REFERENCES task_executions (id) ON DELETE SET NULL;
UPDATE tasks t
   SET lease_execution_id = x.id
  FROM task_executions x
 WHERE x.task_id = t.id AND x.status = 'running' AND t.status = 'leased';

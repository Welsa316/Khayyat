-- Walid approved (December 15): "clinical" and "pharmacy" as whole-word
-- exclusions also blocked hospital IT roles such as Clinical Applications
-- Analyst and Pharmacy Systems Analyst (common Epic-support jobs). Replace
-- them with the clinical and pharmacy job titles they were meant to stop.
-- Pharmacist, nurse, therapist and the clinical technician terms from 008 stay.

WITH narrowed AS (
  SELECT ARRAY[
    'clinical technician', 'clinical support', 'clinical laboratory', 'clinical lab', 'clinical assistant',
    'medical laboratory', 'laboratory scientist', 'pharmacy technician', 'pharmacy tech', 'pharmacy assistant',
    'retail pharmacy', 'pharmacy clerk'
  ]::text[] AS terms
), updated AS (
  UPDATE job_categories c
     SET title_exclude_patterns =
           ARRAY(SELECT t FROM unnest(c.title_exclude_patterns) t WHERE t NOT IN ('clinical', 'pharmacy'))
           || ARRAY(SELECT t FROM unnest((SELECT terms FROM narrowed)) t WHERE NOT (t = ANY (c.title_exclude_patterns)))
   WHERE c.key = 'local_employment'
  RETURNING c.key
)
INSERT INTO audit_log (actor_type, actor_id, action, entity_type, entity_id, details)
SELECT 'user', 'walid', 'category.updated', 'job_category', key,
       jsonb_build_object('change', 'narrowed clinical and pharmacy exclusions so hospital IT roles pass', 'via', 'migration 009',
                          'removed', ARRAY['clinical', 'pharmacy'], 'added', (SELECT terms FROM narrowed))
  FROM updated;

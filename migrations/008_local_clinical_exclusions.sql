-- Walid approved (December 15): the local technical category matches any
-- "technician", so hospital careers sites flood it with clinical technician
-- roles (surgical, sterile processing, phlebotomy, patient care...). Exclude
-- those by name. Terms are whole words and were checked not to catch IT or
-- facilities titles (help desk, desktop support, network, field, biomedical
-- equipment, HVAC, data center technicians; PACS and lab systems analysts).
-- Appends only; anything already in the list is kept and not duplicated.

WITH added AS (
  SELECT ARRAY[
    'surgical', 'sterile', 'sterile processing', 'phlebotomist', 'phlebotomy', 'patient care', 'patient mobility',
    'cna', 'certified nursing', 'nursing assistant', 'medical assistant', 'medical lab', 'lab technician',
    'laboratory technician', 'mental health', 'behavioral health', 'psychiatric', 'ophthalmic', 'hyperbaric',
    'rehab', 'rehabilitation', 'sleep', 'telemetry', 'emergency medical', 'emt', 'paramedic', 'dialysis',
    'respiratory', 'donor', 'apheresis', 'specimen', 'histology', 'anesthesia', 'dental', 'veterinary',
    'ekg', 'eeg', 'cardiovascular', 'orthopedic', 'supply chain'
  ]::text[] AS terms
), updated AS (
  UPDATE job_categories c
     SET title_exclude_patterns = c.title_exclude_patterns || ARRAY(
           SELECT t FROM unnest((SELECT terms FROM added)) t WHERE NOT (t = ANY (c.title_exclude_patterns)))
   WHERE c.key = 'local_employment'
  RETURNING c.key
)
INSERT INTO audit_log (actor_type, actor_id, action, entity_type, entity_id, details)
SELECT 'user', 'walid', 'category.updated', 'job_category', key,
       jsonb_build_object('change', 'excluded clinical technician roles', 'via', 'migration 008', 'terms', (SELECT terms FROM added))
  FROM updated;

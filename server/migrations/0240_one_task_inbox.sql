-- One task inbox (decisions/0300, owner's go 2026-11-09): what is work is a task, and a task is never also a
-- notification. Everything here keeps existing records readable; nothing is deleted that a person wrote.

-- «جواب نداد» counts the tries on a task, «لازم نیست» closes it with a reason, apart from «انجام شد».
-- A dropped task has status 'dropped', so `open_ref` (migration 0210) frees its reason like a done one.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER done_when;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS drop_reason VARCHAR(200) NULL AFTER attempts;

-- What happened on a task besides its closing: a claim, an unanswered call and its note, the reason it was dropped.
-- The note is sealed: a desk note about a call can name a patient's health.
CREATE TABLE IF NOT EXISTS task_notes (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    task_id INT UNSIGNED NOT NULL,
    kind VARCHAR(20) NOT NULL,
    body TEXT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY task_notes_task (clinic_id, task_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The three notifications that became tasks keep each clinic's switch and first role, now as the setting of the
-- task that replaced them (task_data_checks holds every automatic task's switch and role). A rule that reached no
-- role keeps the task's default role, since an unassigned task would be everyone's.
INSERT INTO task_data_checks (clinic_id, check_key, enabled, role, days, updated_by)
SELECT r.clinic_id,
       CASE r.event WHEN 'lead.follow_up' THEN 'lead_follow' WHEN 'patient.lost' THEN 'patient_lost' ELSE 'survey_low' END,
       r.enabled,
       COALESCE(JSON_UNQUOTE(JSON_EXTRACT(r.roles, '$[0]')), IF(r.event = 'survey.low', 'owner', 'reception')),
       NULL,
       r.updated_by
FROM notification_rules r
WHERE r.event IN ('lead.follow_up', 'patient.lost', 'survey.low')
ON DUPLICATE KEY UPDATE check_key = task_data_checks.check_key;

DELETE FROM notification_rules WHERE event IN ('lead.follow_up', 'patient.lost', 'survey.low');

-- The software's own consistency checks leave the task list for «سلامت داده»: their open tasks close, done by
-- nobody, the same as a data task whose reason went away; their switches go with them.
UPDATE tasks SET status = 'done', done_at = CURRENT_TIMESTAMP, done_by = NULL
WHERE status = 'open' AND source = 'data'
  AND (source_ref LIKE 'data:stage\_task\_left:%' OR source_ref LIKE 'data:treatment\_unprocessed:%' OR source_ref LIKE 'data:plan\_uncharged:%');

DELETE FROM task_data_checks WHERE check_key IN ('stage_task_left', 'treatment_unprocessed', 'plan_uncharged');

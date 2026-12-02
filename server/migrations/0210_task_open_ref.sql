-- One open task per outside reason (decisions/0260, owner's go 2026-11-08). `source_ref` names what a task stands
-- for (decisions/0110); until now only the code that wrote a task kept a second one from being made, so a retry or
-- two workers could still leave two open tasks for one missed visit. `open_ref` is the reference while the task is
-- open and NULL once it is done, so a unique key allows one open task per reference and any number of closed ones.
--
-- Older duplicates are closed first, keeping the oldest open one, or the unique key could not be added. They are
-- marked done with nobody as the closer, the same as a task whose reason went away (tasks.ts closeTasks).
UPDATE tasks t
JOIN (
    SELECT clinic_id, source_ref, MIN(id) AS keep_id
    FROM tasks
    WHERE status = 'open' AND source_ref IS NOT NULL
    GROUP BY clinic_id, source_ref
    HAVING COUNT(*) > 1
) d ON d.clinic_id = t.clinic_id AND d.source_ref = t.source_ref
SET t.status = 'done', t.done_at = CURRENT_TIMESTAMP, t.done_by = NULL
WHERE t.status = 'open' AND t.id <> d.keep_id;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS open_ref VARCHAR(80) AS (IF(status = 'open', source_ref, NULL)) PERSISTENT AFTER source_ref;

ALTER TABLE tasks ADD UNIQUE KEY IF NOT EXISTS tasks_open_ref (clinic_id, open_ref);

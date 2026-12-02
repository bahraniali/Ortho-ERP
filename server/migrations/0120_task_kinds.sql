-- Two kinds of task (phase 3.1, decisions/0150): front-office work about a patient or a lead, and
-- back-office work about one of the clinic's things (a supplier, a stock item, a staff member, or a
-- named device, account or lease). Any task may carry a checklist, subtasks and attachments.
-- kind: front | back; category: a key of domain/tasks/catalogue.ts; subject_type with subject_id for
--   the things that have a table (supplier, item, staff), subject_label for the ones that do not yet.
-- parent_id: the task this one is a subtask of; the parent cannot be closed while one is open.
ALTER TABLE tasks
    ADD COLUMN kind VARCHAR(6) NOT NULL DEFAULT 'front' AFTER clinic_id,
    ADD COLUMN category VARCHAR(24) NULL AFTER kind,
    ADD COLUMN lead_id INT UNSIGNED NULL AFTER patient_id,
    ADD COLUMN subject_type VARCHAR(12) NULL AFTER lead_id,
    ADD COLUMN subject_id INT UNSIGNED NULL AFTER subject_type,
    ADD COLUMN subject_label VARCHAR(120) NULL AFTER subject_id,
    ADD COLUMN parent_id INT UNSIGNED NULL AFTER subject_label,
    ADD KEY tasks_lead (lead_id),
    ADD KEY tasks_parent (parent_id);

-- A task that names no patient was always about the clinic's own work.
UPDATE tasks SET kind = 'back' WHERE patient_id IS NULL;

CREATE TABLE IF NOT EXISTS task_checklist_items (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    task_id INT UNSIGNED NOT NULL,
    label VARCHAR(200) NOT NULL,
    position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    done_by INT UNSIGNED NULL,
    done_at TIMESTAMP NULL,
    KEY task_checklist_task (task_id, position),
    CONSTRAINT task_checklist_task_fk FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A file kept with a task (an invoice photo, a service report), sealed like every file
-- (domain/files); never served statically.
CREATE TABLE IF NOT EXISTS task_files (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    task_id INT UNSIGNED NOT NULL,
    path VARCHAR(255) NOT NULL,
    mime VARCHAR(80) NOT NULL,
    size INT UNSIGNED NOT NULL,
    name VARCHAR(160) NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY task_files_task (task_id),
    CONSTRAINT task_files_task_fk FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

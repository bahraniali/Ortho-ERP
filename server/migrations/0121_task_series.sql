-- Recurring tasks and late alerts (phase 3.2, decisions/0151).
-- task_series: one repeated piece of the clinic's work («بستن صندوق» every working day, «شمارش انبار»
--   on the 1st of each Jalali month). Each occurrence becomes an ordinary task with its own copy of
--   the checklist (`source = 'recurring'`, `source_ref = series:<id>:<day>`, made once).
--   frequency: daily | weekly | monthly; every: each N days, weeks or Jalali months (12 = yearly);
--   weekday: 0–6 (Sunday = 0) for weekly; month_day: 1–31 Jalali, the month's last day when shorter;
--   due_min: the minute of the day it is due; lead_days: shown that many days before.
--   next_on: the next occurrence's day; missed occurrences are not made later, only the last one.
-- tasks.late_at / escalated_at: when the person and then the manager were told it is late, once each.
CREATE TABLE IF NOT EXISTS task_series (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    title VARCHAR(200) NOT NULL,
    body TEXT NULL,
    kind VARCHAR(6) NOT NULL DEFAULT 'back',
    category VARCHAR(24) NULL,
    subject_type VARCHAR(12) NULL,
    subject_id INT UNSIGNED NULL,
    subject_label VARCHAR(120) NULL,
    assignee_role VARCHAR(24) NULL,
    assignee_staff_id INT UNSIGNED NULL,
    checklist JSON NOT NULL,
    frequency VARCHAR(8) NOT NULL,
    every SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    weekday TINYINT UNSIGNED NULL,
    month_day TINYINT UNSIGNED NULL,
    workdays_only TINYINT(1) NOT NULL DEFAULT 1,
    due_min SMALLINT UNSIGNED NOT NULL DEFAULT 1200,
    lead_days SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    next_on DATE NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    recipe VARCHAR(40) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY task_series_due (is_active, next_on),
    KEY task_series_clinic (clinic_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE tasks
    ADD COLUMN late_at TIMESTAMP NULL AFTER due_at,
    ADD COLUMN escalated_at TIMESTAMP NULL AFTER late_at,
    ADD KEY tasks_late (status, due_at, late_at);

-- Tasks already late when this arrives are not announced all at once.
UPDATE tasks SET late_at = CURRENT_TIMESTAMP, escalated_at = CURRENT_TIMESTAMP WHERE status = 'open' AND due_at < CURRENT_TIMESTAMP;

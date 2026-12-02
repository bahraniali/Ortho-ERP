-- The completion engine's reminders (phase 5.4, decisions/0085). One row per reminder sent, so the
-- worker, which runs every minute, sends each one once:
--   kind day_end: a doctor's end-of-day task about today's visits left unwritten or unsigned,
--     one per doctor and day;
--   kind escalation: the manager's task about clinical gaps older than the clinic's days, staff_id 0,
--     a new one only once the last one is done.
-- task_id is the task the reminder made.
CREATE TABLE IF NOT EXISTS completion_nudges (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    day DATE NOT NULL,
    kind VARCHAR(12) NOT NULL,
    task_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY completion_nudges_once (clinic_id, kind, staff_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

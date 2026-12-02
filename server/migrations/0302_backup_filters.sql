-- Filtered backups and restore checks (decisions/0346, owner's ask 2026-11-15: «فقط بیماران، فقط بعضی نوبت‌ها»).

-- A saved choice for a filtered backup («بکاپ موردی»): what to keep (`choice`, JSON, checked by
-- domain/backup/filtered.ts) and an optional schedule (`none`, `daily`, `weekly`) at the clinic's backup hour.
-- `last_run_at` is when the schedule last started it, so a schedule runs once per day or week.
CREATE TABLE IF NOT EXISTS backup_filters (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(100) NOT NULL,
    choice TEXT NOT NULL,
    schedule VARCHAR(10) NOT NULL DEFAULT 'none',
    last_run_at TIMESTAMP NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY backup_filters_clinic (clinic_id, schedule)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Which saved filter a run came from (NULL for a full run or a one-off filtered one).
ALTER TABLE backup_runs ADD COLUMN IF NOT EXISTS filter_id INT UNSIGNED NULL AFTER filters;

-- The weekly restore test («آزمایش بازگردانی»): when it last ran, whether every place passed, its verdicts (JSON:
-- one per destination {ref, label, snapshot, ok, filesChecked, problems}), and the failure streak already told.
ALTER TABLE backup_settings
    ADD COLUMN IF NOT EXISTS restore_test_at TIMESTAMP NULL,
    ADD COLUMN IF NOT EXISTS restore_test_ok TINYINT(1) NULL,
    ADD COLUMN IF NOT EXISTS restore_test_results TEXT NULL,
    ADD COLUMN IF NOT EXISTS restore_alert_sent_at TIMESTAMP NULL;

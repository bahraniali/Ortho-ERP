-- «پشتیبان‌گیری» (decisions/0342, owner's ask 2026-11-15): each clinic's own encrypted backups, to Ortho Core's
-- storage and to the places the clinic adds (S3-compatible cloud, SFTP, a folder on the server).

-- One row per clinic. NULL hour and retention numbers mean the server's defaults (BACKUP_HOUR, BACKUP_KEEP_*,
-- set by the Ortho team in Core). `sealed_key` is the clinic's backup key sealed with APP_KEY: the nightly run
-- needs it, and this server already holds the clinic's live data. `key_shown_at` is when the manager saw the key
-- (once). `recovery_copy` puts a copy of the key sealed with APP_KEY into each snapshot's header so the Ortho team
-- can open the clinic's backups when the clinic lost its key. `alert_sent_at` marks the failure streak already told.
CREATE TABLE IF NOT EXISTS backup_settings (
    clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    hour TINYINT UNSIGNED NULL,
    keep_daily SMALLINT UNSIGNED NULL,
    keep_weekly SMALLINT UNSIGNED NULL,
    keep_monthly SMALLINT UNSIGNED NULL,
    key_id VARCHAR(32) NULL,
    sealed_key TEXT NULL,
    key_created_at TIMESTAMP NULL,
    key_shown_at TIMESTAMP NULL,
    recovery_copy TINYINT(1) NOT NULL DEFAULT 1,
    alert_sent_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every clinic that exists now starts its 36 hours of grace (the heartbeat's `backup` check) from this migration.
INSERT IGNORE INTO backup_settings (clinic_id) SELECT id FROM clinics;

-- A place backups go. `kind` core | s3 | sftp | folder; `sealed_config` is the JSON of its fields sealed with
-- APP_KEY (it holds access keys and passwords). At most one `core` row per clinic (checked in the code).
CREATE TABLE IF NOT EXISTS backup_destinations (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    kind VARCHAR(10) NOT NULL,
    label VARCHAR(100) NOT NULL,
    sealed_config TEXT NOT NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    last_check_at TIMESTAMP NULL,
    last_check_ok TINYINT(1) NULL,
    last_check_error VARCHAR(500) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY backup_destinations_clinic (clinic_id, enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One backup run. `trigger` manual | schedule | core; `status` running | ok | partial | failed. `results` is JSON:
-- one entry per destination {ref, label, status, error, bytes, objects_new}. `error` is Persian, for the page.
CREATE TABLE IF NOT EXISTS backup_runs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    kind VARCHAR(10) NOT NULL DEFAULT 'full',
    filters TEXT NULL,
    `trigger` VARCHAR(10) NOT NULL,
    status VARCHAR(10) NOT NULL,
    snapshot VARCHAR(40) NULL,
    started_by INT UNSIGNED NULL,
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMP NULL,
    bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
    objects_new INT UNSIGNED NOT NULL DEFAULT 0,
    objects_total INT UNSIGNED NOT NULL DEFAULT 0,
    results TEXT NULL,
    error VARCHAR(500) NULL,
    KEY backup_runs_clinic (clinic_id, started_at),
    KEY backup_runs_status (status, finished_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Nightly backups of the desktop edition (docs/desktop/contract.md §13.4, decisions/0369). Both tables
-- describe this server, not a clinic: one backup holds the whole database and every clinic's files, so
-- they carry no clinic_id. Never captured for the cloud mirror (the mirror keeps its own backups).
CREATE TABLE IF NOT EXISTS desktop_backup_config (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  folder VARCHAR(500) NULL,
  keep_days SMALLINT UNSIGNED NOT NULL DEFAULT 14,
  hour TINYINT UNSIGNED NOT NULL DEFAULT 2,
  updated_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS desktop_backup_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reason VARCHAR(8) NOT NULL,
  status VARCHAR(8) NOT NULL,
  folder VARCHAR(500) NOT NULL,
  dump_file VARCHAR(500) NULL,
  dump_bytes BIGINT UNSIGNED NULL,
  files_copied INT UNSIGNED NOT NULL DEFAULT 0,
  error VARCHAR(500) NULL,
  started_at DATETIME(3) NOT NULL,
  finished_at DATETIME(3) NULL,
  KEY desktop_backup_runs_started (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

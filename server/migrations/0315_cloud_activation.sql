-- The first full copy of a clinic server's data to its new cloud mirror (desktop edition, decisions/0366; contract
-- docs/desktop/contract.md §11.2). «فعال‌سازی نسخهٔ ابری» pairs the two servers, then the sync loop sends every
-- captured table in pages (keyset by primary key, so a cut-off copy resumes where it stopped) and switches the link
-- to continuous sync. One row (id 1) holds where the copy is: its phase, the `sync_log` seq it started at (changes
-- after it are replayed by the change push), the table in progress and the last key sent, and counts for the
-- settings page. Server-local machinery: excluded from change capture, no clinic_id (one copy serves every clinic
-- on this server).
CREATE TABLE IF NOT EXISTS sync_snapshot (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    phase VARCHAR(8) NOT NULL,
    start_seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
    table_name VARCHAR(64) NULL,
    after_pk LONGTEXT NULL,
    tables_done INT UNSIGNED NOT NULL DEFAULT 0,
    tables_total INT UNSIGNED NOT NULL DEFAULT 0,
    rows_sent BIGINT UNSIGNED NOT NULL DEFAULT 0,
    started_at DATETIME(3) NULL,
    finished_at DATETIME(3) NULL,
    last_error VARCHAR(500) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO sync_snapshot (id, phase) VALUES (1, 'idle');

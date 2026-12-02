-- Patient files copied from the clinic server to its cloud mirror (desktop edition, decisions/0363; contract
-- docs/desktop/contract.md §8). A stored file is immutable (a random name written once), so each one is sent once,
-- as the same sealed bytes, never decrypted on the way. One row per stored file the mirror does not have yet;
-- `sent_bytes` is the resume point of a chunked upload, `priority` 1 holds back large imaging (DICOM, STL, over
-- 5 MB) until every ordinary file is across. Server-local machinery: excluded from change capture, no clinic_id
-- (it serves every clinic on this server, and the path itself names the clinic).
CREATE TABLE IF NOT EXISTS sync_file_queue (
    path VARCHAR(255) CHARACTER SET ascii NOT NULL PRIMARY KEY,
    size BIGINT UNSIGNED NOT NULL,
    priority TINYINT UNSIGNED NOT NULL DEFAULT 0,
    queued_at DATETIME(3) NOT NULL,
    sent_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    next_attempt_at DATETIME(3) NULL,
    sent_at DATETIME(3) NULL,
    last_error VARCHAR(500) NULL,
    KEY sync_file_queue_next (sent_at, priority, queued_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

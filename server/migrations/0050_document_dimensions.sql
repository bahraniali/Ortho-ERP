-- Documents get their three dimensions and their versions (phase 3.1, decisions/0064).
-- treatment_id: the treatment a document belongs to; NULL for one that belongs to the patient only
--   (a national ID card). phase: initial | progress | final | retention, NULL where its group has none.
-- original_path: the file as it arrived when file_path holds a corrected copy (phase 3.7); the
--   original is archived, never deleted. sha256: the fingerprint of the plain bytes, so the same file
--   is not filed twice for one patient.
ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS treatment_id INT UNSIGNED NULL AFTER patient_id,
    ADD COLUMN IF NOT EXISTS phase VARCHAR(12) NULL AFTER kind,
    ADD COLUMN IF NOT EXISTS original_path VARCHAR(255) NULL AFTER file_path,
    ADD COLUMN IF NOT EXISTS sha256 CHAR(64) NULL AFTER size,
    ADD INDEX IF NOT EXISTS documents_treatment (treatment_id),
    ADD INDEX IF NOT EXISTS documents_fingerprint (clinic_id, patient_id, sha256);

-- A clinic's own document kinds, and base kinds it hid. A base kind has a row only once hidden
-- (label NULL: its label lives in code); a clinic's own kind has its label and a `c_` code.
CREATE TABLE IF NOT EXISTS document_kinds (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(24) NOT NULL,
    group_key VARCHAR(16) NOT NULL,
    label VARCHAR(80) NULL,
    hidden TINYINT(1) NOT NULL DEFAULT 0,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY document_kinds_code (clinic_id, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The unfiled inbox and the QR cover sheet (phase 3.6, decisions/0069).
-- inbox_files: files that arrived without a patient (a scanner's batch, a ZIP, several files). Each
--   waits for a person to file it (status filed, document_id) or set it aside (status set_aside, with
--   a note). The sealed file is never deleted: filing points the document at the same stored file.
--   batch and position keep a scan's order, so a cover sheet applies to the pages after it.
--   suggested_*: where the file probably belongs and how sure (0–100) the suggestion is, by
--   `suggested_by` (`cover`: a cover sheet's QR or code; `ocr` from phase 3.8). Never filed on a
--   suggestion alone.
--   cover_sheet_id: set when the file is itself a cover sheet (a separator page, not a document).
-- cover_sheets: a printed page that says whose documents follow; its code (in the QR and printed
--   under it) is unique across clinics and carries no patient data.
CREATE TABLE IF NOT EXISTS cover_sheets (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code CHAR(8) NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NULL,
    kind VARCHAR(24) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY cover_sheets_code (code),
    KEY cover_sheets_patient (clinic_id, patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inbox_files (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    batch CHAR(16) NOT NULL,
    position INT UNSIGNED NOT NULL DEFAULT 0,
    name VARCHAR(255) NULL,
    source VARCHAR(12) NOT NULL DEFAULT 'upload',
    file_path VARCHAR(255) NOT NULL,
    mime VARCHAR(64) NOT NULL,
    size INT UNSIGNED NOT NULL,
    sha256 CHAR(64) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    cover_sheet_id INT UNSIGNED NULL,
    suggested_patient_id INT UNSIGNED NULL,
    suggested_treatment_id INT UNSIGNED NULL,
    suggested_kind VARCHAR(24) NULL,
    suggested_by VARCHAR(8) NULL,
    confidence TINYINT UNSIGNED NULL,
    document_id INT UNSIGNED NULL,
    note VARCHAR(300) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by INT UNSIGNED NULL,
    decided_at TIMESTAMP NULL,
    KEY inbox_files_status (clinic_id, status, id),
    KEY inbox_files_batch (clinic_id, batch, position),
    KEY inbox_files_fingerprint (clinic_id, sha256)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Data import from the clinic's previous software (roadmap phase 1.7, decisions/0010).
-- The uploaded table is kept sealed with APP_KEY between the preview and the import, because it
-- holds national codes and mobiles; `result` keeps the report of the finished import.
CREATE TABLE IF NOT EXISTS import_batches (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    kind VARCHAR(16) NOT NULL,
    file_name VARCHAR(200) NULL,
    row_count INT UNSIGNED NOT NULL,
    sealed_rows MEDIUMTEXT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'preview',
    result MEDIUMTEXT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMP NULL,
    KEY imports_clinic (clinic_id, created_at)
);

-- Patients brought from the old software keep their batch, so a wrong import can be found and reviewed.
ALTER TABLE patients ADD COLUMN IF NOT EXISTS import_batch_id INT UNSIGNED NULL AFTER lab_patient_ref;

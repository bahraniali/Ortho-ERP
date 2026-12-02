-- «مراجعه‌کننده» or «بیمار» (decisions/0135): a person who only came for a consultation is not yet a
-- patient of the clinic (owner's rule 2026-11-01). `became_patient_at` is set when their first real
-- treatment starts, and only then do they get a file number (`file_no`, counted per clinic).
ALTER TABLE patients ADD COLUMN IF NOT EXISTS became_patient_at TIMESTAMP NULL;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS file_no INT UNSIGNED NULL;
ALTER TABLE patients ADD UNIQUE INDEX IF NOT EXISTS patients_file_no (clinic_id, file_no);

-- Existing records: a patient is whoever started a treatment other than the consultation; people
-- imported from the old software or followed in the patient app were already under treatment.
UPDATE patients p
    JOIN (
        SELECT t.patient_id, MIN(t.started_at) AS first_at
        FROM patient_treatments t JOIN services s ON s.id = t.service_id
        WHERE s.code <> 'consultation'
        GROUP BY t.patient_id
    ) f ON f.patient_id = p.id
SET p.became_patient_at = f.first_at
WHERE p.became_patient_at IS NULL;

UPDATE patients SET became_patient_at = created_at
WHERE became_patient_at IS NULL AND (import_batch_id IS NOT NULL OR app_attached_at IS NOT NULL);

UPDATE patients p
    JOIN (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY clinic_id ORDER BY became_patient_at, id) AS n
        FROM patients WHERE became_patient_at IS NOT NULL
    ) r ON r.id = p.id
SET p.file_no = r.n
WHERE p.file_no IS NULL;

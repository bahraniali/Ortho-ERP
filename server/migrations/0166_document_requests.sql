-- A doctor's request for a new document of a kind (decisions/0198): documents of that kind taken before
-- the request stop counting until a newer one is filed. Rows are kept as the record's history.
CREATE TABLE IF NOT EXISTS document_requests (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    kind VARCHAR(24) NOT NULL,
    note VARCHAR(300) NULL,
    requested_by INT UNSIGNED NULL,
    requested_on DATE NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY document_requests_patient (clinic_id, patient_id, kind),
    CONSTRAINT document_requests_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

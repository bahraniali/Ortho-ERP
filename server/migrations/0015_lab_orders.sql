-- Aligner orders placed at ORTHO Lab from a patient record. The lab owns the case; this row is a
-- cache of its code/status/missing items so the list works without a lab call per row.
CREATE TABLE IF NOT EXISTS lab_orders (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    lab_case_id BIGINT UNSIGNED NULL,
    lab_code VARCHAR(32) NULL,
    service VARCHAR(32) NOT NULL DEFAULT 'aligner',
    status VARCHAR(32) NOT NULL DEFAULT 'draft',
    step VARCHAR(64) NULL,
    missing TEXT NULL,
    notes VARCHAR(1000) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    synced_at TIMESTAMP NULL,
    KEY lab_orders_clinic (clinic_id, status, id),
    KEY lab_orders_patient (patient_id, id),
    CONSTRAINT lab_orders_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

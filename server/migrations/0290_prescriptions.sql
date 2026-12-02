-- «نسخهٔ دارو» (decisions/0334, phase 2 of the plan of 2026-11-13): the clinic's own list of drugs with the dose and
-- amount it usually writes, and each prescription a doctor issued (printed on the clinic's letterhead and kept in the
-- patient's documents). The lines of a prescription are health data, so they are sealed with APP_KEY.
CREATE TABLE IF NOT EXISTS clinic_drugs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    dose VARCHAR(200) NULL,
    amount VARCHAR(60) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY clinic_drugs_name (clinic_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS prescriptions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    items MEDIUMTEXT NOT NULL,
    document_id INT UNSIGNED NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY prescriptions_patient (clinic_id, patient_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The pre-visit form a patient fills from a link (phase 9.1, decisions/0106). The answers are sealed
-- with APP_KEY and reach the record only when staff press «ثبت در پرونده».
CREATE TABLE IF NOT EXISTS intake_forms (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    submitted_at DATETIME NULL,
    answers TEXT NULL,
    applied_at DATETIME NULL,
    applied_by INT UNSIGNED NULL,
    KEY intake_patient (clinic_id, patient_id, id),
    CONSTRAINT intake_clinic FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT intake_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- «نظرسنجی» and «معرفی دوستان» (phase 9.7, decisions/0112).
-- surveys: one per patient now and then after a completed visit; comment sealed with APP_KEY.
-- leads.referred_by_patient_id: the patient whose referral link the friend used.
CREATE TABLE IF NOT EXISTS surveys (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    appointment_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    score TINYINT UNSIGNED NULL,
    comment TEXT NULL,
    answered_at DATETIME NULL,
    UNIQUE KEY surveys_visit (appointment_id),
    KEY surveys_patient (clinic_id, patient_id, created_at),
    CONSTRAINT surveys_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE leads ADD COLUMN referred_by_patient_id INT UNSIGNED NULL AFTER patient_id;

-- «چارت دندان» (phase 11.3, decisions/0118): what the doctor finds on each tooth, one row per finding,
-- never changed afterwards, so each tooth keeps its history. Signed sessions' general-dentistry
-- actions (filling, root canal…) are read from clinical_actions and not copied here.
CREATE TABLE IF NOT EXISTS tooth_findings (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    -- FDI number: 11–48 permanent, 51–85 primary.
    tooth TINYINT UNSIGNED NOT NULL,
    state VARCHAR(20) NOT NULL,
    -- Surface letters among M, O, D, B, L (e.g. 'MO'); null for the whole tooth.
    surfaces VARCHAR(5) NULL,
    -- Free text, sealed like the record's notes.
    note TEXT NULL,
    recorded_by INT UNSIGNED NULL,
    recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY tooth_findings_patient (clinic_id, patient_id, tooth),
    CONSTRAINT tooth_findings_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- «برچسب بیمار» (decisions/0204): the clinic's free labels on a patient («VIP»، «حساس به درد»، «همکار»),
-- shown on the list and the patient page and used as a filter. Same shape as lead_tags.
CREATE TABLE IF NOT EXISTS patient_tags (
    patient_id INT UNSIGNED NOT NULL,
    clinic_id INT UNSIGNED NOT NULL,
    tag VARCHAR(40) NOT NULL,
    PRIMARY KEY (patient_id, tag),
    KEY patient_tags_clinic (clinic_id, tag),
    CONSTRAINT patient_tags_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

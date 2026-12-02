-- Clinical sessions (phase 2.1, decisions/0057): the clinical record of one visit for one treatment,
-- and the actions done in it. A visit has at most one session per treatment (a walk-in without a
-- treatment has one general session): unit, doctor queue and patient file all open the same row.
-- status: draft | signed (signing and amendments come with phase 2.5). Action details are sealed
-- with APP_KEY like every other clinical note. Actions are never deleted: removed_at hides a draft one.
CREATE TABLE IF NOT EXISTS clinical_sessions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    visit_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NULL,
    stage_instance_id INT UNSIGNED NULL,
    clinician_id INT UNSIGNED NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'draft',
    version INT UNSIGNED NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    treatment_key INT UNSIGNED AS (IFNULL(treatment_id, 0)) PERSISTENT,
    UNIQUE KEY clinical_sessions_visit_treatment (visit_id, treatment_key),
    KEY clinical_sessions_patient (clinic_id, patient_id, created_at),
    KEY clinical_sessions_status (clinic_id, status),
    CONSTRAINT clinical_sessions_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT clinical_sessions_visit_fk FOREIGN KEY (visit_id) REFERENCES visits (id),
    CONSTRAINT clinical_sessions_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id),
    CONSTRAINT clinical_sessions_treatment_fk FOREIGN KEY (treatment_id) REFERENCES patient_treatments (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clinical_actions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    session_id INT UNSIGNED NOT NULL,
    code VARCHAR(40) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'performed',
    details TEXT NULL,
    sort INT UNSIGNED NOT NULL DEFAULT 0,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    removed_at DATETIME NULL,
    removed_by INT UNSIGNED NULL,
    KEY clinical_actions_session (session_id, removed_at, sort),
    CONSTRAINT clinical_actions_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT clinical_actions_session_fk FOREIGN KEY (session_id) REFERENCES clinical_sessions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

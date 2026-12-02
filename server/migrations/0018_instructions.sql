-- The doctor's instructions for patients (owner's scenario S5, decisions/0020).
-- instruction_templates: the clinic's ready texts per app treatment type ('general' = every
--   treatment); copied to a patient when the patient joins the app with none of their own.
-- patient_instructions: one patient's list, in the doctor's order; the same list is shown under
--   «درمان» in the patient app (sent whole to ORTHO Lab on every change).
CREATE TABLE IF NOT EXISTS instruction_templates (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    treatment_type VARCHAR(20) NOT NULL,
    title VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY instruction_templates_clinic (clinic_id, treatment_type, position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS patient_instructions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    title VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY patient_instructions_patient (clinic_id, patient_id, position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

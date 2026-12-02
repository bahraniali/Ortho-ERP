-- «فرم‌های مطب» (decisions/0331, phase 2 of the plan of 2026-11-13): forms a clinic builds itself (a questionnaire before
-- surgery, a special consent, a history of its own) and the copies its patients fill in, by a link or at the desk on a
-- tablet. A filled copy keeps the questions as they were asked (`fields`), so a later change of the form never
-- rewrites it; its answers are sealed with APP_KEY like every patient note.
CREATE TABLE IF NOT EXISTS clinic_forms (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    title VARCHAR(120) NOT NULL,
    intro VARCHAR(500) NULL,
    fields TEXT NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY clinic_forms_clinic (clinic_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS patient_forms (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    form_id INT UNSIGNED NOT NULL,
    title VARCHAR(120) NOT NULL,
    intro VARCHAR(500) NULL,
    fields TEXT NOT NULL,
    answers MEDIUMTEXT NULL,
    filled_at DATETIME NULL,
    filled_via VARCHAR(10) NULL,
    expires_at DATETIME NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY patient_forms_patient (clinic_id, patient_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

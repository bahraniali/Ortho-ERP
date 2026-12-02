-- Advice after the visit («توصیه‌ها», decisions/0289, owner's decision 2026-11-09): advice texts belong to each
-- treatment and are edited on its page; each visit of the treatment picks its default advice; at the end of a
-- session the doctor sends it (edited for this patient if need be) into the patient app's list and/or by SMS.
-- The separate «الگوهای دستور درمان» page and the per-stage choices are gone: their rows are copied into the
-- treatments at start (domain/services/treatmentAdvice.ts `moveEveryClinicsTemplates`) and marked `moved_at`,
-- so the copy runs once and never brings back what the clinic deleted later.

-- The patient app's treatment type a treatment is connected to («به اپ بیمار وصل شود»); NULL = not connected.
-- The app shows its «درمان» section by this type, so it is also the default for a patient of the treatment
-- who joins the app.
ALTER TABLE services ADD COLUMN app_treatment_type VARCHAR(20) NULL AFTER summary;

-- An existing treatment takes the type most of its patients in the app already have, else the ready
-- orthodontic treatments' own type, so templates of that type find their treatments below.
UPDATE services s SET s.app_treatment_type = COALESCE(
    (SELECT p.app_treatment_type FROM patient_treatments pt INNER JOIN patients p ON p.id = pt.patient_id
        WHERE pt.service_id = s.id AND p.app_treatment_type IS NOT NULL
        GROUP BY p.app_treatment_type ORDER BY COUNT(*) DESC, p.app_treatment_type LIMIT 1),
    CASE s.code WHEN 'ortho_fixed' THEN 'fixed' WHEN 'ortho_aligner' THEN 'aligner' ELSE NULL END
);

-- One advice text of a treatment, with its two independent switches: «در اپ» (into the patient's list in the
-- app, kept for the treatment) and «پیامک» (one SMS after the visit). `from_template_id` names the old
-- template it was copied from, so the start-up copy never copies one twice into the same treatment.
CREATE TABLE IF NOT EXISTS treatment_advice (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NOT NULL,
    title VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    in_app TINYINT(1) NOT NULL DEFAULT 0,
    sms TINYINT(1) NOT NULL DEFAULT 0,
    position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    from_template_id INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY treatment_advice_template (service_id, from_template_id),
    KEY treatment_advice_service (clinic_id, service_id, position),
    CONSTRAINT treatment_advice_service_fk FOREIGN KEY (service_id) REFERENCES services (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The advice a visit of the treatment (its appointment type code) proposes at the end of its session.
CREATE TABLE IF NOT EXISTS visit_advice (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NOT NULL,
    visit_code VARCHAR(40) NOT NULL,
    advice_id INT UNSIGNED NOT NULL,
    sort SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    UNIQUE KEY visit_advice_once (service_id, visit_code, advice_id),
    KEY visit_advice_clinic (clinic_id, service_id),
    CONSTRAINT visit_advice_advice_fk FOREIGN KEY (advice_id) REFERENCES treatment_advice (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- What a session's end sends (or, before the signature, the doctor's edited list). The text is kept as sent,
-- so the session's file shows what the patient got even after the treatment's advice changes. `app_result`:
-- sent, failed, full (the app list had no room) or NULL (not for the app); the SMS is a patient_notices row.
CREATE TABLE IF NOT EXISTS session_advice (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    session_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    advice_id INT UNSIGNED NULL,
    title VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    in_app TINYINT(1) NOT NULL DEFAULT 0,
    sms TINYINT(1) NOT NULL DEFAULT 0,
    position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    app_result VARCHAR(12) NULL,
    sms_result VARCHAR(12) NULL,
    notice_id BIGINT UNSIGNED NULL,
    sent_at TIMESTAMP NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY session_advice_session (clinic_id, session_id, position),
    CONSTRAINT session_advice_session_fk FOREIGN KEY (session_id) REFERENCES clinical_sessions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Set when the doctor saved the session's list by hand (even empty), so the visit's defaults no longer apply.
ALTER TABLE clinical_sessions ADD COLUMN advice_edited_at TIMESTAMP NULL;

-- The start-up copy marks what it moved (see the top of this file).
ALTER TABLE instruction_templates ADD COLUMN moved_at TIMESTAMP NULL;
ALTER TABLE stage_instructions ADD COLUMN moved_at TIMESTAMP NULL;

-- An advice SMS carries the doctor's text, longer than a visit notice; Core splits and charges it per part.
ALTER TABLE patient_notices MODIFY text TEXT NOT NULL;

-- People who asked about treatment but are not patients yet (owner's scenario S7, decisions/0023).
-- leads: one per enquiry; `status` new → contacted → booked → won (became a patient, `patient_id`)
--   or lost (with a reason). `external_ref` keeps an enquiry from another app (Ortho.ir, S8) once.
-- lead_tags: the clinic's free labels («الاینر»، «بزرگسال»…), for filtering.
-- lead_notes: the follow-up log (notes, calls, status changes); the body is sealed with APP_KEY
--   because people describe their teeth and health in it.
CREATE TABLE IF NOT EXISTS leads (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(160) NOT NULL,
    mobile VARCHAR(15) NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'phone',
    interest VARCHAR(160) NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'new',
    next_follow_up_on DATE NULL,
    assigned_to INT UNSIGNED NULL,
    patient_id INT UNSIGNED NULL,
    lost_reason VARCHAR(200) NULL,
    external_ref VARCHAR(64) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY leads_external (clinic_id, external_ref),
    KEY leads_clinic_status (clinic_id, status, next_follow_up_on),
    KEY leads_clinic_mobile (clinic_id, mobile)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_tags (
    lead_id INT UNSIGNED NOT NULL,
    clinic_id INT UNSIGNED NOT NULL,
    tag VARCHAR(40) NOT NULL,
    PRIMARY KEY (lead_id, tag),
    KEY lead_tags_clinic (clinic_id, tag)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_notes (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    lead_id INT UNSIGNED NOT NULL,
    kind VARCHAR(12) NOT NULL,
    body TEXT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY lead_notes_lead (lead_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Patient instructions attached to a stage of a treatment's process («مسیر درمان», decisions/0241, owner's ask
-- 2026-11-07). When a person completes that stage for a patient, the templates listed here are added to the
-- patient's instruction list (never twice). Keyed by the stage's key so the attachment survives new versions of
-- the process as long as the stage keeps its key; saved at once, not with the treatment's publish.
CREATE TABLE IF NOT EXISTS stage_instructions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NOT NULL,
    stage_key VARCHAR(40) NOT NULL,
    template_id INT UNSIGNED NOT NULL,
    sort INT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY stage_instructions_once (clinic_id, service_id, stage_key, template_id),
    KEY stage_instructions_template (clinic_id, template_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

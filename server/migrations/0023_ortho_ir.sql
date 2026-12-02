-- Ortho.ir's bookings and enquiries into the clinic (owner's scenario S8, decisions/0026).
-- clinics.ortho_ir_*: the secret part of the webhook address the doctor pastes in Ortho.ir, the
--   webhook secret Ortho.ir showed once (sealed with APP_KEY), and whose time a booking takes.
-- external_visits: one row per Ortho.ir visit, kept in step with its webhooks; the visit holds the
--   clinician's time through a schedule block and lands in «سرنخ‌ها» as a lead.
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS ortho_ir_hook_token VARCHAR(48) NULL,
    ADD COLUMN IF NOT EXISTS ortho_ir_webhook_secret TEXT NULL,
    ADD COLUMN IF NOT EXISTS ortho_ir_clinician_id INT UNSIGNED NULL,
    ADD UNIQUE KEY IF NOT EXISTS clinics_ortho_ir_hook (ortho_ir_hook_token);

CREATE TABLE IF NOT EXISTS external_visits (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    source VARCHAR(20) NOT NULL,
    external_id VARCHAR(80) NOT NULL,
    name VARCHAR(160) NOT NULL,
    phone VARCHAR(20) NULL,
    starts_at DATETIME NULL,
    ends_at DATETIME NULL,
    status VARCHAR(20) NOT NULL,
    lead_id INT UNSIGNED NULL,
    block_id INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY external_visits_ref (clinic_id, source, external_id),
    KEY external_visits_when (clinic_id, starts_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

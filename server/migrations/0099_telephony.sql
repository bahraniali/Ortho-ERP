-- «تلفنچی» (decisions/0139): the clinic's cloud phone. One connection per clinic (its web-service token
-- sealed with APP_KEY, the service its calls go through, and a random secret in the webhook addresses),
-- each staff member's extension, and every call the app placed or heard about.
CREATE TABLE IF NOT EXISTS telephony_settings (
    clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,
    provider VARCHAR(20) NOT NULL DEFAULT 'telefonchy',
    token TEXT NOT NULL,
    service_id VARCHAR(40) NULL,
    hook_secret VARCHAR(64) NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY telephony_settings_secret (hook_secret)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE staff ADD COLUMN IF NOT EXISTS phone_exten VARCHAR(20) NULL;

CREATE TABLE IF NOT EXISTS phone_calls (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    direction VARCHAR(10) NOT NULL,
    number VARCHAR(20) NOT NULL,
    staff_id INT UNSIGNED NULL,
    patient_id INT UNSIGNED NULL,
    lead_id INT UNSIGNED NULL,
    provider_ref VARCHAR(64) NULL,
    status VARCHAR(20) NOT NULL,
    result VARCHAR(20) NULL,
    note TEXT NULL,
    wait_seconds INT UNSIGNED NULL,
    talk_seconds INT UNSIGNED NULL,
    file_id VARCHAR(64) NULL,
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMP NULL,
    created_by INT UNSIGNED NULL,
    UNIQUE KEY phone_calls_ref (clinic_id, direction, provider_ref),
    KEY phone_calls_patient (clinic_id, patient_id, id),
    KEY phone_calls_lead (clinic_id, lead_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

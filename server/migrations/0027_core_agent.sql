-- The settings the Ortho team set for this server in Ortho Core, as last applied (decisions/0030).
-- Kept so that a restart while Core is away still runs with them. Server-wide, not per clinic:
-- they replace .env values, and one server has one .env, so this table has no clinic_id.
-- `sealed_values` is JSON sealed with APP_KEY (lib/crypto.ts): it holds secrets (SMS, lab, Space).
CREATE TABLE IF NOT EXISTS core_settings (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    version INT UNSIGNED NOT NULL,
    sealed_values MEDIUMTEXT NOT NULL,
    applied_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

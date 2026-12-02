-- «بیمه در صف قیمت» (decisions/0223, owner's ask 2026-11-03): an
-- insurer's tariff for one price level of one treatment, in rials: what the insurer pays and the patient's
-- share it asks for (فرانشیز); together they are the insurer's tariff. `over_tariff` says what happens when
-- the clinic's price is above that tariff: the patient pays the difference with a signed consent
-- (`consent`), the treatment is given without insurance (`without`), or the patient chooses at «درمان
-- جدید» (`patient_choice`). A level's row wins over the insurer's percent coverage (0176).
CREATE TABLE IF NOT EXISTS insurance_level_tariffs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    insurer_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NOT NULL,
    -- The level's key in the treatment's price catalogue; '' for a treatment priced without levels.
    level_key VARCHAR(64) NOT NULL DEFAULT '',
    insurer_pays BIGINT UNSIGNED NOT NULL,
    patient_share BIGINT UNSIGNED NOT NULL DEFAULT 0,
    over_tariff ENUM('consent', 'without', 'patient_choice') NOT NULL DEFAULT 'patient_choice',
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY insurance_level_tariffs_level (insurer_id, service_id, level_key),
    KEY insurance_level_tariffs_service (clinic_id, service_id),
    CONSTRAINT insurance_level_tariffs_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT insurance_level_tariffs_insurer_fk FOREIGN KEY (insurer_id) REFERENCES insurers (id),
    CONSTRAINT insurance_level_tariffs_service_fk FOREIGN KEY (service_id) REFERENCES services (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Each insurer's defaults for a new level row (owner's ask 2026-11-03 «در تنظیمات بیمه، تنظیمات پیش‌فرض
-- هم بذار»): the rule above the tariff and the patient's share as a percent of the tariff. They only fill
-- the form; a saved row keeps its own values.
ALTER TABLE insurers
    ADD COLUMN default_over_tariff ENUM('consent', 'without', 'patient_choice') NOT NULL DEFAULT 'patient_choice' AFTER required_documents,
    ADD COLUMN default_share_percent TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER default_over_tariff;

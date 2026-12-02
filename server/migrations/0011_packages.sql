-- The clinic's packages (roadmap phase 2.3, decisions/0013): a copy of its subscriptions in Ortho
-- Core, refreshed after each purchase and on the packages page, so a feature check never waits
-- on Core. Core stays the record (and the wallet); this table may be rebuilt from it at any time.
CREATE TABLE IF NOT EXISTS clinic_subscriptions (
    core_id CHAR(36) NOT NULL PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    plan VARCHAR(48) NOT NULL,
    label VARCHAR(160) NOT NULL,
    feature VARCHAR(48) NOT NULL,
    quota_gb INT UNSIGNED NULL,
    months TINYINT UNSIGNED NOT NULL,
    price_rials BIGINT NOT NULL,
    starts_at TIMESTAMP NOT NULL,
    ends_at TIMESTAMP NOT NULL,
    KEY clinic_subscriptions_feature (clinic_id, feature, ends_at),
    CONSTRAINT clinic_subscriptions_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

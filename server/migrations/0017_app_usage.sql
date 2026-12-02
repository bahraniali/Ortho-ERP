-- The patient app is paid per active patient per month through Ortho Core (owner's decision
-- 2026-10-25, decisions/0019).
-- app_usage: one row per patient who had app access at some point in a month (Tehran calendar);
--   lab_case = an ORTHO Lab aligner patient, free.
-- app_usage_bills: one report to Core per clinic and month; status charged | unpaid | free.
-- patients.app_finished_at: treatment over in the app (retainer mode), no longer counted.
-- clinics.app_default_access: new patients are given app access by default.
CREATE TABLE IF NOT EXISTS app_usage (
    clinic_id INT UNSIGNED NOT NULL,
    period CHAR(7) NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    lab_case TINYINT(1) NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, period, patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_usage_bills (
    clinic_id INT UNSIGNED NOT NULL,
    period CHAR(7) NOT NULL,
    quantity INT UNSIGNED NOT NULL,
    amount_rials BIGINT NULL,
    status VARCHAR(16) NOT NULL,
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMP NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, period)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE patients
    ADD COLUMN IF NOT EXISTS app_finished_at TIMESTAMP NULL AFTER app_attached_at;

ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS app_default_access TINYINT(1) NOT NULL DEFAULT 0 AFTER app_first;

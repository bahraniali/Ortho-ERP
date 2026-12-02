-- Extra services charged from the doctor's signature (pricing stage 3, decisions/0185): when a signed
-- session records an extra's clinical action beyond what the treatment's price covers, a draft charge
-- waits here for the desk to confirm (posting it to `patient_ledger`), change or dismiss it
-- (owner's decision 2026-11-01). One row per session and extra; the doctor's share at the time is
-- kept with it, so a later price change never alters what was earned.
-- status: draft | posted | dismissed. A dismissed row still counts its uses, so the next signature
-- does not ask for them again.
CREATE TABLE IF NOT EXISTS extra_charges (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NOT NULL,
    session_id INT UNSIGNED NOT NULL,
    extra_key VARCHAR(40) NOT NULL,
    label VARCHAR(80) NOT NULL,
    qty SMALLINT UNSIGNED NOT NULL,
    unit_amount BIGINT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    share_percent_bp SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    share_fixed BIGINT UNSIGNED NOT NULL DEFAULT 0,
    status VARCHAR(10) NOT NULL DEFAULT 'draft',
    ledger_id INT UNSIGNED NULL,
    note VARCHAR(300) NULL,
    decided_by INT UNSIGNED NULL,
    decided_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY extra_charges_session (session_id, extra_key),
    KEY extra_charges_patient (clinic_id, patient_id, status),
    KEY extra_charges_treatment (treatment_id, extra_key),
    CONSTRAINT extra_charges_treatment_fk FOREIGN KEY (treatment_id) REFERENCES patient_treatments (id),
    CONSTRAINT extra_charges_session_fk FOREIGN KEY (session_id) REFERENCES clinical_sessions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

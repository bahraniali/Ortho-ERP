-- «بیمه» (phase 11.2, decisions/0117): the insurers a clinic works with and each patient's policy,
-- so the desk can issue an insurance invoice (صورتحساب بیمه) for a treatment.
CREATE TABLE IF NOT EXISTS insurers (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    -- The insurer's usual share of a treatment, in percent, and its ceiling per treatment in rials (null: none).
    share_percent TINYINT UNSIGNED NOT NULL DEFAULT 0,
    ceiling_rials BIGINT UNSIGNED NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY insurers_name (clinic_id, name),
    CONSTRAINT insurers_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One policy per patient. The policy number is personal: sealed with APP_KEY like the national code.
CREATE TABLE IF NOT EXISTS patient_insurance (
    patient_id INT UNSIGNED NOT NULL PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    insurer_id INT UNSIGNED NOT NULL,
    policy_no TEXT NULL,
    valid_until DATE NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY patient_insurance_clinic (clinic_id),
    CONSTRAINT patient_insurance_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id),
    CONSTRAINT patient_insurance_insurer_fk FOREIGN KEY (insurer_id) REFERENCES insurers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

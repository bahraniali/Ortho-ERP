-- «طلب از بیمه» (decisions/0214): the insurer's part of a covered treatment (frozen at start, 0213) is a
-- claim on the insurer, never the patient's debt. Money the insurer pays is kept per payment, append-only.
-- Closing a claim moves whatever the insurer did not pay (کسور) to the patient's ledger: always, by the
-- owner's choice of 2026-11-02 10:49Z, which the patient signed in the treatment's contract.
CREATE TABLE IF NOT EXISTS insurance_claims (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    insurer_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    -- awaiting_contract until the contract is signed (like the plan, decisions/0171); cancelled when the
    -- treatment stops before that.
    status ENUM('awaiting_contract', 'open', 'submitted', 'closed', 'cancelled') NOT NULL DEFAULT 'open',
    submitted_on DATE NULL,
    reference VARCHAR(60) NULL,
    shortfall BIGINT UNSIGNED NOT NULL DEFAULT 0,
    closed_at DATETIME NULL,
    closed_by INT UNSIGNED NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY insurance_claims_treatment (treatment_id),
    KEY insurance_claims_status (clinic_id, status),
    CONSTRAINT insurance_claims_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT insurance_claims_insurer_fk FOREIGN KEY (insurer_id) REFERENCES insurers (id),
    CONSTRAINT insurance_claims_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id),
    CONSTRAINT insurance_claims_treatment_fk FOREIGN KEY (treatment_id) REFERENCES patient_treatments (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS insurance_claim_payments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    claim_id INT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    received_on DATE NOT NULL,
    note VARCHAR(300) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY insurance_claim_payments_claim (claim_id),
    CONSTRAINT insurance_claim_payments_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT insurance_claim_payments_claim_fk FOREIGN KEY (claim_id) REFERENCES insurance_claims (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

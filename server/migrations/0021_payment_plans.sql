-- Installment plans for a treatment's fee (owner's scenario S7, decisions/0024). Amounts in rials.
-- payment_plans: what the patient agreed to pay for one treatment (or in general), and its state.
-- plan_installments: the agreed schedule; what is paid on each comes from `payments.installment_id`
--   (the payments table stays the one record of money received).
CREATE TABLE IF NOT EXISTS payment_plans (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NULL,
    title VARCHAR(160) NOT NULL,
    total INT UNSIGNED NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'active',
    cancel_reason VARCHAR(200) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY payment_plans_patient (clinic_id, patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS plan_installments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    plan_id INT UNSIGNED NOT NULL,
    seq SMALLINT UNSIGNED NOT NULL,
    due_on DATE NOT NULL,
    amount INT UNSIGNED NOT NULL,
    UNIQUE KEY plan_installments_seq (plan_id, seq),
    KEY plan_installments_due (clinic_id, due_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE payments ADD COLUMN IF NOT EXISTS installment_id INT UNSIGNED NULL AFTER appointment_id,
    ADD KEY IF NOT EXISTS payments_installment (installment_id);

-- A treatment's advance («پیش‌دریافت درمان», decisions/0172): money taken after the consult, before the
-- treatment starts. The payment itself stays in `payments` (and its ledger row); this row says it is an
-- advance, for which service, and the consent wording the patient agreed to. When the treatment's
-- installment plan is built the payment is put on the plan's first installment (`applied_plan_id`).
CREATE TABLE IF NOT EXISTS treatment_advances (
    payment_id INT UNSIGNED NOT NULL PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NULL,
    consent VARCHAR(600) NOT NULL,
    applied_plan_id INT UNSIGNED NULL,
    applied_at TIMESTAMP NULL,
    created_by INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY treatment_advances_open (clinic_id, patient_id, applied_plan_id),
    CONSTRAINT treatment_advances_payment_fk FOREIGN KEY (payment_id) REFERENCES payments (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

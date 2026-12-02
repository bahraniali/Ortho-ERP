-- Numbered invoices and pre-invoices (decisions/0262, owner's decisions 2026-11-08). The ledger stays the only
-- source of the balance (decisions/0073); an invoice is a numbered paper for one ledger charge so the patient,
-- the insurer and the accountant can name it. Numbers are gap-free per clinic and per series, taken under the
-- clinic row's lock like file numbers (patients/status.ts):
-- - `invoice`: one per charge row written from the day this ships (no numbers for older rows); a reversed charge
--   gets a numbered correction (`kind = correction`) that names the invoice it corrects and the reversal row;
-- - `pre`: a pre-invoice for an open offer or a plan waiting for its contract; its own series, never exported.
-- Rows are only added: an issued invoice never changes.
CREATE TABLE IF NOT EXISTS patient_invoices (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    series VARCHAR(8) NOT NULL,
    number INT UNSIGNED NOT NULL,
    kind VARCHAR(12) NOT NULL,
    ledger_id INT UNSIGNED NULL,
    corrects_id INT UNSIGNED NULL,
    source_ref VARCHAR(60) NULL,
    treatment_id INT UNSIGNED NULL,
    amount BIGINT UNSIGNED NOT NULL,
    title VARCHAR(200) NOT NULL,
    created_by INT UNSIGNED NULL,
    issued_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY patient_invoices_number (clinic_id, series, number),
    UNIQUE KEY patient_invoices_ledger (ledger_id),
    UNIQUE KEY patient_invoices_source (clinic_id, series, source_ref),
    KEY patient_invoices_patient (clinic_id, patient_id, issued_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

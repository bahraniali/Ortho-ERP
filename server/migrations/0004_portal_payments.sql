-- Patient portal and payments. A visit type may carry a fee (in rials, like service prices) that a patient booking
-- online pays before the visit is confirmed, as the clinic's payment.gate policy says.
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS fee INT UNSIGNED NOT NULL DEFAULT 0 AFTER self_bookable;

-- Each clinic is paid into its own account: its ZarinPal merchant and the card for transfers.
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS zarinpal_merchant VARCHAR(36) NULL,
    ADD COLUMN IF NOT EXISTS card_number VARCHAR(19) NULL,
    ADD COLUMN IF NOT EXISTS card_holder VARCHAR(120) NULL;

-- Uploaded files: stored encrypted on disk (storage/), never served as static files. A file a
-- patient sends counts for process prerequisites only after staff accept it.
ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS mime VARCHAR(40) NULL AFTER file_path,
    ADD COLUMN IF NOT EXISTS size INT UNSIGNED NULL AFTER mime,
    ADD COLUMN IF NOT EXISTS source VARCHAR(12) NOT NULL DEFAULT 'staff' AFTER size,
    ADD COLUMN IF NOT EXISTS accepted_by INT UNSIGNED NULL AFTER source,
    ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMP NULL AFTER accepted_by;

-- method: zarinpal | card | cash | pos. status: pending | submitted (card receipt waiting for
-- finance) | paid | failed | rejected | cancelled.
CREATE TABLE IF NOT EXISTS payments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    appointment_id INT UNSIGNED NULL,
    amount INT UNSIGNED NOT NULL,
    method VARCHAR(12) NOT NULL,
    status VARCHAR(12) NOT NULL,
    authority VARCHAR(64) NULL,
    ref_id VARCHAR(64) NULL,
    card_pan VARCHAR(24) NULL,
    tracking_code VARCHAR(40) NULL,
    receipt_document_id INT UNSIGNED NULL,
    payer_mobile VARCHAR(11) NULL,
    note VARCHAR(300) NULL,
    reviewed_by INT UNSIGNED NULL,
    reviewed_at TIMESTAMP NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    paid_at TIMESTAMP NULL,
    UNIQUE KEY payments_authority (authority),
    KEY payments_clinic (clinic_id, status, id),
    KEY payments_appointment (appointment_id),
    KEY payments_patient (patient_id, id),
    CONSTRAINT payments_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

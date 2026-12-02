-- «ارسال لینک پرداخت» (decisions/0351, owner's decision 2026-11-15): reception sends a patient one link to pay what
-- they owe, or part of it, through the clinic's own gateway. One row per link; the money itself is a `payments` row
-- like any online payment, so the ledger gets it exactly as today.
--   status: open → paid (the gateway confirmed a payment made from it) or cancelled (by staff, or replaced by a newer
--           link); «expired» and «opened» are read from expires_at and opened_at, never written.
--   channel: how it went out: app (the patient app's chat, with its push), auto (Bale, else SMS, through Ortho Core),
--           sms, or none (not sent: the desk hands the link over); NULL while it is being sent.
CREATE TABLE IF NOT EXISTS payment_links (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'open',
    channel VARCHAR(6) NULL,
    notice_id INT UNSIGNED NULL,
    expires_at DATETIME NOT NULL,
    opened_at DATETIME NULL,
    paid_at DATETIME NULL,
    payment_id INT UNSIGNED NULL,
    created_by INT UNSIGNED NOT NULL,
    cancelled_by INT UNSIGNED NULL,
    cancelled_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY payment_links_patient (clinic_id, patient_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The gateway payment a link started, so the callback marks the link paid in the same transaction as the money.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_link_id INT UNSIGNED NULL;
CREATE INDEX IF NOT EXISTS payments_link ON payments (payment_link_id);

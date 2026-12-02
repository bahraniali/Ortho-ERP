-- «بستن صندوق» and the accounting export (phase 4.7, decisions/0079).
-- till_closures: one closing per clinic and day, never changed. totals: JSON of what the system
--   recorded that day by method (rials); expected_cash minus refunds paid back; counted_cash what the
--   person counted; difference = counted - expected, explained in note when not zero.
-- clinics.accounting_codes: JSON of the account codes the export writes, set by finance (the codes of
--   the clinic's own chart in Sepidar or Hesabfa).
CREATE TABLE IF NOT EXISTS till_closures (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    day DATE NOT NULL,
    totals TEXT NOT NULL,
    expected_cash BIGINT NOT NULL,
    counted_cash BIGINT NOT NULL,
    difference BIGINT NOT NULL,
    note VARCHAR(300) NULL,
    last_payment_id INT UNSIGNED NOT NULL DEFAULT 0,
    closed_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY till_closures_day (clinic_id, day)
);

ALTER TABLE clinics ADD COLUMN IF NOT EXISTS accounting_codes TEXT NULL AFTER money_unit;

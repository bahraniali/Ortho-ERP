-- «ثبت دریافت» (phase 4.2, decisions/0074).
-- clinics.money_unit: how this clinic types and reads amounts, `toman` or `rial`. Display and input
--   only: every amount is still stored and checked in whole rials.
-- payments.reference, terminal: a card reader's retrieval reference (RRN) and terminal, typed from the
--   slip until a reader reports them itself (after alpha, owner's decision 2026-10-27).
-- payments.request_key: one per opened «ثبت دریافت» form, so a second click or a retried request
--   finds the payment it already made instead of making another.
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS money_unit VARCHAR(5) NOT NULL DEFAULT 'toman';
ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS reference VARCHAR(40) NULL AFTER tracking_code,
    ADD COLUMN IF NOT EXISTS terminal VARCHAR(20) NULL AFTER reference,
    ADD COLUMN IF NOT EXISTS request_key CHAR(36) NULL AFTER terminal;
CREATE UNIQUE INDEX IF NOT EXISTS payments_request_key ON payments (clinic_id, request_key);
CREATE INDEX IF NOT EXISTS payments_tracking ON payments (clinic_id, tracking_code);
CREATE INDEX IF NOT EXISTS payments_reference ON payments (clinic_id, reference);

-- Payments started from the patient app (owner's scenario S7, decisions/0025): where the gateway's
-- callback sends the patient afterwards (the app's own page, checked against LAB_URL's origin).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS return_url VARCHAR(500) NULL AFTER payer_mobile;

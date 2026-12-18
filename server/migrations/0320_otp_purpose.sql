-- One-time codes by purpose (decisions/0390, owner's go 2026-12-18; identity audit: staff sign-in codes and patient
-- codes shared one table with nothing saying which was which). A code is checked only for the purpose, and the
-- subject (e.g. `patient:12` for «شماره عوض شد»), it was sent for. Rows written before this column are `legacy`,
-- which no check ever asks for: they lived two minutes anyway.
ALTER TABLE otp_codes
    ADD COLUMN IF NOT EXISTS purpose VARCHAR(32) NOT NULL DEFAULT 'legacy' AFTER mobile,
    ADD COLUMN IF NOT EXISTS subject VARCHAR(64) NULL AFTER purpose;

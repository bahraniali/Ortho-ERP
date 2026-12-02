-- Staff can also sign in with a password, so the clinic works without an SMS provider.
-- Codes by SMS stay available when an SMS provider is configured.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS password_hash VARCHAR(100) NULL AFTER mobile,
    ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMP NULL AFTER password_hash;

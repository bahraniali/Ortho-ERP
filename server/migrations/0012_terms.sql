-- Which terms of use a clinic accepted, and who accepted them (roadmap phase 2.5, decisions/0015).
-- Clinics made before the terms existed keep NULL; they are asked when the owner next creates one.
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS terms_version VARCHAR(16) NULL,
    ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMP NULL,
    ADD COLUMN IF NOT EXISTS terms_accepted_by INT UNSIGNED NULL;

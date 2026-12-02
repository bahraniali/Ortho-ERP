-- The doctor's signature on a clinical session (phase 2.5, decisions/0061). A signed session is the
-- record: only the signature moves the treatment's stage on, and a signed session changes only through
-- an amendment, which keeps what was signed before. status: draft | signed | amending (a signed
-- session reopened by an amendment; signing it again does not move the stage a second time).
ALTER TABLE clinical_sessions
    ADD COLUMN IF NOT EXISTS outcome VARCHAR(60) NULL AFTER version,
    ADD COLUMN IF NOT EXISTS signed_by INT UNSIGNED NULL AFTER outcome,
    ADD COLUMN IF NOT EXISTS signed_at DATETIME NULL AFTER signed_by;

-- One row per amendment: why, who opened it, and the signed text it replaced (sealed like the
-- actions). signed_by/signed_at are filled when the amended session is signed again.
CREATE TABLE IF NOT EXISTS clinical_session_amendments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    session_id INT UNSIGNED NOT NULL,
    reason VARCHAR(300) NOT NULL,
    previous TEXT NOT NULL,
    previous_signed_by INT UNSIGNED NULL,
    previous_signed_at DATETIME NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    signed_by INT UNSIGNED NULL,
    signed_at DATETIME NULL,
    KEY clinical_session_amendments_session (session_id, id),
    CONSTRAINT clinical_session_amendments_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT clinical_session_amendments_session_fk FOREIGN KEY (session_id) REFERENCES clinical_sessions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

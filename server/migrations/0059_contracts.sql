-- Contracts and consents signed by SMS code (phase 4.4, decisions/0076).
-- document_texts: the clinic's own wording of the contract's and the consent's terms, by code
--   (`contract`, `consent`). Append only: a change is a new version; a signed document keeps the exact
--   text it showed in its own sealed data.
-- signature_requests: a page waiting for the patient's (or guardian's) code. `data` is the page's data,
--   sealed, so what is signed is exactly what was shown; `page_hash` is the shown page's fingerprint.
--   `code_hash` is an HMAC of the code (the code itself is never stored). At most 5 tries, 15 minutes.
--   Once signed, `document_id` is the locked document issued with the signature on it.
CREATE TABLE IF NOT EXISTS document_texts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(20) NOT NULL,
    version INT UNSIGNED NOT NULL,
    body TEXT NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY document_texts_version (clinic_id, code, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS signature_requests (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    template VARCHAR(40) NOT NULL,
    data MEDIUMTEXT NOT NULL,
    page_hash CHAR(64) NOT NULL,
    signer_name VARCHAR(150) NOT NULL,
    signer_mobile VARCHAR(20) NOT NULL,
    signer_relation VARCHAR(40) NULL,
    code_hash CHAR(64) NOT NULL,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    status VARCHAR(10) NOT NULL DEFAULT 'sent',
    expires_at DATETIME NOT NULL,
    document_id INT UNSIGNED NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    signed_at DATETIME NULL,
    KEY signature_requests_patient (clinic_id, patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

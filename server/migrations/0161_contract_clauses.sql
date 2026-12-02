-- The clinic's clause library for contracts and consents (pricing stage 4, decisions/0187): each
-- clause is versioned (a save is a new row of the same code), may show only under a condition
-- (a minor, installments, an extra or level in the price) and may hold merge fields `{{key}}` filled
-- from the record. A service lists the clauses of its own contract and consent, in order, in its
-- versioned definition; a signed document keeps the text it showed.
CREATE TABLE IF NOT EXISTS contract_clauses (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(40) NOT NULL,
    version INT UNSIGNED NOT NULL,
    kind VARCHAR(10) NOT NULL,
    title VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    condition_key VARCHAR(60) NOT NULL DEFAULT 'always',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY contract_clauses_version (clinic_id, code, version),
    KEY contract_clauses_clinic (clinic_id, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Layered contracts and consents (decisions/0230, owner's ask 2026-11-03): a category or a treatment may
-- have its own list of library clauses for its contract and for its consent. When switched on, the nearest
-- one (the treatment, then its category and each one above) replaces the clinic's general wording whole.
-- `scope` names what `target_id` points at: a row of service_categories or of services. The list is kept
-- when switched off, so switching it back on restores it.
CREATE TABLE IF NOT EXISTS contract_layers (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    scope ENUM('category', 'service') NOT NULL,
    target_id INT UNSIGNED NOT NULL,
    kind ENUM('contract', 'consent') NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    clauses JSON NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY contract_layers_target (clinic_id, scope, target_id, kind),
    CONSTRAINT contract_layers_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A treatment's own clause lists (decisions/0187) lived in its published definition; each non-empty one
-- becomes that treatment's switched-on layer, so every contract prints exactly as before.
INSERT IGNORE INTO contract_layers (clinic_id, scope, target_id, kind, is_active, clauses)
SELECT s.clinic_id, 'service', s.id, 'contract', 1, JSON_EXTRACT(v.definition, '$.contract.clauses')
FROM services s JOIN service_versions v ON v.id = s.current_version_id
WHERE JSON_LENGTH(JSON_EXTRACT(v.definition, '$.contract.clauses')) > 0;

INSERT IGNORE INTO contract_layers (clinic_id, scope, target_id, kind, is_active, clauses)
SELECT s.clinic_id, 'service', s.id, 'consent', 1, JSON_EXTRACT(v.definition, '$.contract.consent')
FROM services s JOIN service_versions v ON v.id = s.current_version_id
WHERE JSON_LENGTH(JSON_EXTRACT(v.definition, '$.contract.consent')) > 0;

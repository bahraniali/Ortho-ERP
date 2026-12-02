-- A form's request key (decisions/0261, owner's go 2026-11-08): the browser makes one random key when a form opens
-- and sends it with the form, so a second click or a retried request returns what the first one made instead of
-- making it twice (a second patient from one lead, a second treatment, a second hand-written ledger row). The
-- payments table keeps its own column for this (decisions/0074); this table serves every other form.
-- `scope` names the action (`lead.convert`, `treatment.start`, `ledger.adjust`), `result_id` what it made.
CREATE TABLE IF NOT EXISTS request_keys (
    clinic_id INT UNSIGNED NOT NULL,
    scope VARCHAR(32) NOT NULL,
    request_key CHAR(36) NOT NULL,
    result_id INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, scope, request_key),
    KEY request_keys_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

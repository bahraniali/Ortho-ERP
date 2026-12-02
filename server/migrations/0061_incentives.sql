-- Penalties and rewards (phase 4.8, decisions/0080).
-- incentive_rules: the clinic's rule per event, versioned like processes: a change is a new row, and a
--   contract cites the exact version it printed. kind penalty | reward; amount in rials; param the
--   event's number (hours before a visit for late_cancel, days past due for installment_overdue).
-- incentive_citations: the rule versions a signed contract printed; only cited rules apply to a
--   patient, so nobody is charged by a rule they did not sign.
-- incentive_suggestions: what the worker found, waiting for finance (suggested → approved |
--   dismissed); subject names the event once (e.g. `no_show:appointment:12`), so it is suggested once.
CREATE TABLE IF NOT EXISTS incentive_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    event VARCHAR(24) NOT NULL,
    version INT UNSIGNED NOT NULL,
    kind VARCHAR(8) NOT NULL,
    amount BIGINT NOT NULL,
    param INT UNSIGNED NOT NULL DEFAULT 0,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY incentive_rules_version (clinic_id, event, version)
);

CREATE TABLE IF NOT EXISTS incentive_citations (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    document_id INT UNSIGNED NOT NULL,
    rule_id INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY incentive_citations_rule (document_id, rule_id),
    KEY incentive_citations_patient (clinic_id, patient_id)
);

CREATE TABLE IF NOT EXISTS incentive_suggestions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    rule_id INT UNSIGNED NOT NULL,
    subject VARCHAR(64) NOT NULL,
    kind VARCHAR(8) NOT NULL,
    amount BIGINT NOT NULL,
    detail VARCHAR(200) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'suggested',
    ledger_id INT UNSIGNED NULL,
    decided_by INT UNSIGNED NULL,
    decided_at DATETIME NULL,
    note VARCHAR(300) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY incentive_suggestions_subject (clinic_id, subject),
    KEY incentive_suggestions_status (clinic_id, status)
);

-- Doctor earnings (phase 4.9, decisions/0081).
-- earning_rules: how one doctor is paid, versioned: a change is a new row, and a settlement names the
--   version it used. basis collected | billed | none, percent_bp the share of that basis in basis
--   points (2500 = 25%), per_action a JSON object of clinical action code → rials per signed action.
-- earning_settlements: one period of one doctor, settled once and never changed. Periods follow each
--   other: the next one starts the day after the last one ended (unique start per doctor), so no day
--   is paid twice. The figures are kept as they were computed that day.
CREATE TABLE IF NOT EXISTS earning_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    version INT UNSIGNED NOT NULL,
    basis VARCHAR(10) NOT NULL,
    percent_bp INT UNSIGNED NOT NULL DEFAULT 0,
    per_action TEXT NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY earning_rules_version (clinic_id, staff_id, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS earning_settlements (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    period_from DATE NOT NULL,
    period_to DATE NOT NULL,
    rule_id INT UNSIGNED NULL,
    billed BIGINT NOT NULL,
    collected BIGINT NOT NULL,
    actions TEXT NOT NULL,
    amount BIGINT NOT NULL,
    note VARCHAR(300) NULL,
    created_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY earning_settlements_period (clinic_id, staff_id, period_from),
    KEY earning_settlements_staff (clinic_id, staff_id, period_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

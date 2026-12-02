-- The clinic's automation rules (decisions/0134): «وقتی ← اگر ← آن‌وقت», with an optional follow-up
-- loop («پیگیری تا انجام»). A rule only looks at events after `active_from`, so switching a rule on
-- never floods the task list with the past. Each (rule, event) is run once: `automation_runs` keeps
-- where every run stands, so the worker can repeat its tick safely.
CREATE TABLE IF NOT EXISTS automation_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    definition JSON NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    active_from TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    recipe VARCHAR(40) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY automation_rules_clinic (clinic_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS automation_runs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    rule_id INT UNSIGNED NOT NULL,
    event_key VARCHAR(80) NOT NULL,
    patient_id INT UNSIGNED NULL,
    lead_id INT UNSIGNED NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'waiting',
    attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    next_at TIMESTAMP NULL,
    task_id INT UNSIGNED NULL,
    outcome VARCHAR(20) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at TIMESTAMP NULL,
    UNIQUE KEY automation_runs_event (rule_id, event_key),
    KEY automation_runs_due (status, next_at),
    KEY automation_runs_clinic (clinic_id, rule_id, status),
    CONSTRAINT automation_runs_rule_fk FOREIGN KEY (rule_id) REFERENCES automation_rules (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

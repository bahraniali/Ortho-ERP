-- Retainers and the long-term recall after a treatment (phase 9.3, decisions/0108).
-- retention_plans: what the patient wears on each jaw and the months after the start when they are
--   checked; ended_at closes the plan (the patient left, or the doctor ended retention).
-- retention_checks: a check that happened (or was skipped), by its place in the schedule.
CREATE TABLE IF NOT EXISTS retention_plans (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NULL,
    upper_kind VARCHAR(20) NOT NULL,
    lower_kind VARCHAR(20) NOT NULL,
    started_on DATE NOT NULL,
    months JSON NOT NULL,
    note VARCHAR(500) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME NULL,
    KEY retention_patient (clinic_id, patient_id),
    CONSTRAINT retention_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS retention_checks (
    plan_id INT UNSIGNED NOT NULL,
    seq TINYINT UNSIGNED NOT NULL,
    status VARCHAR(10) NOT NULL,
    done_on DATE NOT NULL,
    by_user INT UNSIGNED NULL,
    PRIMARY KEY (plan_id, seq),
    CONSTRAINT retention_check_plan FOREIGN KEY (plan_id) REFERENCES retention_plans (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

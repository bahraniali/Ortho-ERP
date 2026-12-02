-- «دستمزد پزشک برای هر درمان» (decisions/0241, owner's ask 2026-11-07): a fee rule on a treatment or a
-- category that REPLACES the doctor's base earning rule for that treatment's money. One row per
-- (target, doctor or every doctor, version); a new save is a new version and retires the previous
-- (`retired_at`), so a settlement can name the versions it used and stay reproducible.
--   target/target_id: 'service' (services.id) or 'category' (service_categories.id);
--   staff_id: the doctor, NULL = every doctor without a rule of their own on the same target;
--   mode: 'percent' (percent_bp of `basis`, collected or billed, after the deductions when set),
--         'per_case' (amount in rials, credited in full on the treatment's start day to its lead doctor:
--         owner's choice 2026-11-07), 'per_session' (amount per signed session of the doctor on the treatment).
CREATE TABLE IF NOT EXISTS treatment_fee_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    target VARCHAR(10) NOT NULL,
    target_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NULL,
    version INT UNSIGNED NOT NULL,
    mode VARCHAR(12) NOT NULL,
    percent_bp INT UNSIGNED NOT NULL DEFAULT 0,
    amount BIGINT NOT NULL DEFAULT 0,
    basis VARCHAR(10) NOT NULL DEFAULT 'collected',
    deduct_materials TINYINT(1) NOT NULL DEFAULT 0,
    deduct_lab TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    retired_at DATETIME NULL,
    UNIQUE KEY treatment_fee_rules_version (clinic_id, target, target_id, staff_id, version),
    KEY treatment_fee_rules_active (clinic_id, retired_at),
    CONSTRAINT treatment_fee_rules_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The treatment fee rules a settlement was computed with (JSON list of items with rule id and version),
-- kept beside the base rule's id so the period can be recomputed as it was.
ALTER TABLE earning_settlements ADD COLUMN fee_rules TEXT NULL AFTER actions;

-- «شرط‌ها و خودکارها» (decisions/0297, owner's decision 3 of 2026-11-09): the clinic's default conditions, inherited
-- by every treatment whose shape they fit (domain/services/conditions.ts). One row per clinic holding the ticked
-- list; a clinic without a row has the starter defaults (guardian consent under 18 for every treatment, the
-- contract before the first session of a treatment with more than one visit). A treatment's own additions and
-- switched-off defaults live in its version's JSON definition (`conditions`), like its sessions (decisions/0296).
-- Whether an unmet condition makes a task, and for which role, is kept per kind in task_data_checks (`cond_<kind>`).
CREATE TABLE IF NOT EXISTS treatment_condition_defaults (
    clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,
    items JSON NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

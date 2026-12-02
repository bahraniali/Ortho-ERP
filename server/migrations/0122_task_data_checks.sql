-- Tasks the clinic's own records make (phase 3.3, decisions/0152): an item to reorder, a lot about
-- to expire, a doctor's month to settle, a lab-bound visit whose order has not arrived. One row per
-- clinic and check when the clinic changed its default (domain/tasks/fromData.ts CHECKS): no row
-- means the default. role: who the task is for; days: the check's one number (e.g. expiry warning).
CREATE TABLE IF NOT EXISTS task_data_checks (
    clinic_id INT UNSIGNED NOT NULL,
    check_key VARCHAR(24) NOT NULL,
    enabled TINYINT(1) NOT NULL,
    role VARCHAR(24) NULL,
    days SMALLINT UNSIGNED NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, check_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Where «انجام» takes the person (decisions/0152, 0153): a page inside the clinic app, e.g.
-- /inventory/shopping for an item to reorder. Null: the task's own page.
ALTER TABLE tasks ADD COLUMN link VARCHAR(200) NULL AFTER source_ref;

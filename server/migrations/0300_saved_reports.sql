-- «گزارش‌ساز» (decisions/0345, owner's ask 2026-11-15): the reports a person builds and saves with a name.
-- `staff_id` is the maker's staff row (only they change or delete it); `shared` = 1 lists it for the whole
-- clinic, though each viewer still needs the permission of its dataset. `definition` is the report as JSON
-- (domain/reports/definition.ts), checked against its dataset every time it is read, since datasets change.
CREATE TABLE IF NOT EXISTS saved_reports (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    shared TINYINT(1) NOT NULL DEFAULT 0,
    definition JSON NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY saved_reports_clinic (clinic_id, shared),
    KEY saved_reports_staff (clinic_id, staff_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

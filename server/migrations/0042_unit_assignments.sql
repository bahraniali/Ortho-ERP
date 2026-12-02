-- Units (phase 1.2, decisions/0050): which visit sits on which unit (any of the clinic's resources:
-- a chair, a room, the X-ray), from when to when. A row is never deleted: the rows are the day's
-- history of the units. The two generated columns hold the ids only while the row is open, so the
-- unique keys allow one open row per resource and one per visit; the database itself refuses a
-- double seating that two desks attempt at the same moment.
CREATE TABLE IF NOT EXISTS unit_assignments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    visit_id INT UNSIGNED NOT NULL,
    resource_id INT UNSIGNED NOT NULL,
    seated_at DATETIME NOT NULL,
    released_at DATETIME NULL,
    seated_by INT UNSIGNED NULL,
    released_by INT UNSIGNED NULL,
    open_resource_id INT UNSIGNED AS (IF(released_at IS NULL, resource_id, NULL)) PERSISTENT,
    open_visit_id INT UNSIGNED AS (IF(released_at IS NULL, visit_id, NULL)) PERSISTENT,
    UNIQUE KEY unit_assignments_open_resource (open_resource_id),
    UNIQUE KEY unit_assignments_open_visit (open_visit_id),
    KEY unit_assignments_visit (visit_id),
    KEY unit_assignments_clinic (clinic_id, seated_at),
    CONSTRAINT unit_assignments_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT unit_assignments_visit_fk FOREIGN KEY (visit_id) REFERENCES visits (id),
    CONSTRAINT unit_assignments_resource_fk FOREIGN KEY (resource_id) REFERENCES resources (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Reports pinned to a person's «خانه» (decisions/0345): a ready report by its key, or a saved one by its id
-- (exactly one of the two), its headline figure or a small chart, in the person's order. Each pin is checked
-- against the person's permissions every time «خانه» opens, so a pin they may no longer see is left out.
CREATE TABLE IF NOT EXISTS dashboard_pins (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    report_key VARCHAR(40) NULL,
    saved_report_id INT UNSIGNED NULL,
    display VARCHAR(10) NOT NULL DEFAULT 'figure',
    sort INT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY dashboard_pins_staff (clinic_id, staff_id, sort),
    KEY dashboard_pins_saved (saved_report_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

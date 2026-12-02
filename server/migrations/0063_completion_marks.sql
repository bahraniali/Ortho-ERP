-- The record completion engine (phase 5.1, decisions/0082). Gaps themselves are never stored: each is
-- computed from the records by its rule, so filling it anywhere makes it go away. What is stored is a
-- person's answer to a gap that should not be filled now:
--   not_applicable («مورد ندارد», a reason is required): hidden for good;
--   later («بعداً»): hidden until the day `until`, then shown again.
-- gap_key names the gap (`contract_unsigned:treatment:12`), unique per clinic: one answer per gap,
-- replaced by a later answer.
CREATE TABLE IF NOT EXISTS completion_marks (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    gap_key VARCHAR(80) NOT NULL,
    mark VARCHAR(16) NOT NULL,
    until DATE NULL,
    reason VARCHAR(300) NULL,
    created_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY completion_marks_gap (clinic_id, gap_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

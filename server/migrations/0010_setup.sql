-- The clinic's setup checklist (roadmap phase 2.2, decisions/0012). Most steps are worked out from
-- the clinic's own records; this table keeps only what a person said by hand ("checked it",
-- "not needed"), so a step a record already proves never needs a mark.
CREATE TABLE IF NOT EXISTS clinic_setup_marks (
    clinic_id INT UNSIGNED NOT NULL,
    step VARCHAR(32) NOT NULL,
    marked_by INT UNSIGNED NULL,
    marked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, step),
    CONSTRAINT clinic_setup_marks_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT clinic_setup_marks_user_fk FOREIGN KEY (marked_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The owner may hide the dashboard card before every step is done; the /setup page stays.
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS setup_hidden_at TIMESTAMP NULL;

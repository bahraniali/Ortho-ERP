-- The clinical action catalogue (phase 2.2, decisions/0058): each clinic's versioned list of the
-- actions a session can hold and the fields each asks for. Like services and processes, only a draft
-- changes; publishing freezes it and retires the previous version. A clinic gets version 1 from the
-- starting catalogue the first time it is read, so new and existing clinics need no seeding.
-- Each action remembers the version it was written with, so it reads the same after later edits.
CREATE TABLE IF NOT EXISTS action_catalogues (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    version_no SMALLINT UNSIGNED NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'draft',
    definition JSON NOT NULL,
    created_by INT UNSIGNED NULL,
    published_by INT UNSIGNED NULL,
    published_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY action_catalogues_no (clinic_id, version_no),
    CONSTRAINT action_catalogues_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE clinical_actions
    ADD COLUMN catalogue_id INT UNSIGNED NULL AFTER code,
    ADD CONSTRAINT clinical_actions_catalogue_fk FOREIGN KEY (catalogue_id) REFERENCES action_catalogues (id);

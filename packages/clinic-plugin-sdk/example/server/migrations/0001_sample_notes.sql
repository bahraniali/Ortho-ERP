-- The sample plugin's one table (decisions/0373): a note per clinic. Like every table of the app it carries
-- clinic_id, and its name starts with the plugin's key so it never meets the app's or another plugin's.
CREATE TABLE IF NOT EXISTS sample_notes_items (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id BIGINT UNSIGNED NOT NULL,
    text VARCHAR(500) NOT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    created_at DATETIME(3) NOT NULL,
    KEY sample_notes_items_clinic (clinic_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

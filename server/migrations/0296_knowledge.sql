-- «دانشنامه» (decisions/0340, owner's go 2026-11-14): the clinic's own book of rules and know-how, and each doctor's
-- book of the methods and materials they use, read by the assistants the manager assigns to them.

-- One entry of a book. `doctor_id` is the doctor's staff row; NULL is the clinic's book. `kind` is 'must' or
-- 'must_not' (one line of the «باید و نباید» card, always essential) or 'note' (a method, a material, a video).
-- `version` goes up when the content changes, so a reader confirms the new wording again.
CREATE TABLE IF NOT EXISTS knowledge_items (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    doctor_id INT UNSIGNED NULL,
    kind VARCHAR(10) NOT NULL,
    title VARCHAR(200) NOT NULL,
    why VARCHAR(300) NULL,
    body TEXT NULL,
    link_url VARCHAR(500) NULL,
    material_kind_id INT UNSIGNED NULL,
    service_id INT UNSIGNED NULL,
    is_essential TINYINT(1) NOT NULL DEFAULT 0,
    version INT UNSIGNED NOT NULL DEFAULT 1,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    updated_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY knowledge_items_book (clinic_id, doctor_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pictures and PDFs kept with an entry, sealed like every file (domain/files).
CREATE TABLE IF NOT EXISTS knowledge_files (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    item_id INT UNSIGNED NOT NULL,
    path VARCHAR(255) NOT NULL,
    mime VARCHAR(100) NOT NULL,
    size INT UNSIGNED NOT NULL,
    name VARCHAR(200) NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY knowledge_files_item (item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Who confirmed which entry, at which version: «خواندم» on a note, «خواندم و رعایت می‌کنم» on the card.
CREATE TABLE IF NOT EXISTS knowledge_reads (
    clinic_id INT UNSIGNED NOT NULL,
    item_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    version INT UNSIGNED NOT NULL,
    read_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (item_id, staff_id),
    KEY knowledge_reads_staff (clinic_id, staff_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Which assistant works with which doctor, set by the manager. An ended assignment is kept as the record;
-- `open_pair` makes one open assignment per doctor and assistant.
CREATE TABLE IF NOT EXISTS assistant_assignments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    doctor_id INT UNSIGNED NOT NULL,
    assistant_id INT UNSIGNED NOT NULL,
    assigned_by INT UNSIGNED NULL,
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMP NULL,
    ended_by INT UNSIGNED NULL,
    open_pair VARCHAR(30) AS (IF(ended_at IS NULL, CONCAT(doctor_id, ':', assistant_id), NULL)) PERSISTENT,
    UNIQUE KEY assistant_assignments_open (clinic_id, open_pair),
    KEY assistant_assignments_assistant (clinic_id, assistant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

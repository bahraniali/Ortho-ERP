-- «ظاهر و سربرگ» (decisions/0282, owner's «موافقم» 2026-11-09): each clinic's logo, its doctors' stamp images and
-- how its printed pages (letters, consent forms, contracts) are laid out.
-- clinic_images rows never change and are never deleted: an issued document names the image it was printed with,
-- so it prints the same years later. The clinic's current choice is in clinic_appearance.
CREATE TABLE IF NOT EXISTS clinic_images (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    purpose VARCHAR(16) NOT NULL,
    staff_id INT UNSIGNED NULL,
    mime VARCHAR(32) NOT NULL,
    bytes MEDIUMBLOB NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY clinic_images_clinic (clinic_id, purpose)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clinic_appearance (
    clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,
    print_layout JSON NULL,
    logo_id INT UNSIGNED NULL,
    logo_dark_id INT UNSIGNED NULL,
    stamps JSON NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- «پزشکان همکار» (decisions/0283, owner's ask 2026-11-09): the doctors a clinic writes letters to, so the «به:» field
-- of a letter is picked, not typed. `ortho_id` is the doctor's id in Ortho.ir's public directory when picked from it.
-- A colleague is never deleted (letters were written to them); `archived_at` hides one from the list.
CREATE TABLE IF NOT EXISTS colleague_doctors (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(150) NOT NULL,
    specialty VARCHAR(100) NULL,
    city VARCHAR(80) NULL,
    mobile VARCHAR(15) NULL,
    address VARCHAR(300) NULL,
    note VARCHAR(500) NULL,
    ortho_id VARCHAR(64) NULL,
    last_letter_at TIMESTAMP NULL,
    archived_at TIMESTAMP NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY colleague_doctors_clinic (clinic_id, archived_at, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The doctors the clinic already wrote to, one row per name (the latest letter's specialty and mobile).
INSERT INTO colleague_doctors (clinic_id, name, specialty, mobile, last_letter_at, created_at)
SELECT l.clinic_id, l.recipient_name, l.recipient_specialty, l.recipient_mobile, l.created_at, l.created_at
FROM letters l
JOIN (
    SELECT clinic_id, recipient_name, MAX(id) AS last_id
    FROM letters
    WHERE recipient_kind <> 'internal' AND recipient_name IS NOT NULL AND recipient_name <> '' AND status <> 'cancelled'
    GROUP BY clinic_id, recipient_name
) last ON last.last_id = l.id
WHERE NOT EXISTS (SELECT 1 FROM colleague_doctors c WHERE c.clinic_id = l.clinic_id AND c.name = l.recipient_name);

-- A doctor who only works with ORTHO Lab gets a free clinic with the lab module on their first
-- sign-in here (owner's decision 2026-10-25, decisions/0035).
--
-- clinics.lab_free_at / lab_free_reason: the lab module is on for this clinic at no charge, whatever
-- Ortho Core's module answer says, and why (`lab_doctor`). Core still decides every other module.
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS lab_free_at DATETIME NULL AFTER app_first,
    ADD COLUMN IF NOT EXISTS lab_free_reason VARCHAR(40) NULL AFTER lab_free_at;

-- Which ORTHO Lab doctor account a clinic stands for. One clinic per lab doctor (UNIQUE), so two
-- first sign-ins at once (the doctor and their secretary) cannot make two clinics. The lab keys a
-- doctor by mobile, so `doctor_mobile` is the clinic user whose calls show that doctor's cases.
CREATE TABLE IF NOT EXISTS clinic_lab_links (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    lab_doctor_id BIGINT UNSIGNED NOT NULL,
    doctor_user_id INT UNSIGNED NOT NULL,
    doctor_mobile VARCHAR(11) NOT NULL,
    -- 'doctor': made at the doctor's own first sign-in; 'secretary': at their secretary's.
    linked_via VARCHAR(20) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY clinic_lab_links_doctor (lab_doctor_id),
    KEY clinic_lab_links_clinic (clinic_id),
    CONSTRAINT clinic_lab_links_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id) ON DELETE CASCADE,
    CONSTRAINT clinic_lab_links_user_fk FOREIGN KEY (doctor_user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

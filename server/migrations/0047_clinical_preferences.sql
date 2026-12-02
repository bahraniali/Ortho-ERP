-- Clinical defaults (phase 2.3, decisions/0059): the clinic's and each doctor's preferred values for
-- action fields (bracket system, slot, elastic hours…) and each doctor's wire sequence. One row per
-- clinic with staff_id NULL (the clinic's layer) and one per doctor; the generated staff_key makes the
-- NULL row unique too. The catalogue's own defaults are the layer below; the patient's current state
-- (computed, not stored) is the layer above.
CREATE TABLE IF NOT EXISTS clinical_preferences (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NULL,
    staff_key INT UNSIGNED AS (IFNULL(staff_id, 0)) PERSISTENT,
    prefs JSON NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY clinical_preferences_owner (clinic_id, staff_key),
    CONSTRAINT clinical_preferences_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT clinical_preferences_staff_fk FOREIGN KEY (staff_id) REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

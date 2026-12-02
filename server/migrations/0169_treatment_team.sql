-- «تیم درمان» (decisions/0202): who fills each role a service names (surgeon, prosthodontist, …) on one
-- treatment. The roles, their share and their stages live in the service version; this holds only the
-- person, so a treatment keeps its version's roles and a later version never changes them.
CREATE TABLE IF NOT EXISTS treatment_team (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    treatment_id INT UNSIGNED NOT NULL,
    role VARCHAR(40) NOT NULL,
    staff_id INT UNSIGNED NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY treatment_team_role (treatment_id, role),
    KEY treatment_team_staff (clinic_id, staff_id),
    CONSTRAINT treatment_team_treatment_fk FOREIGN KEY (treatment_id) REFERENCES patient_treatments (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

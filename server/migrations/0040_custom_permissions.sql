-- Customizable permissions (decisions/0045, owner's rule 2026-10-30: every role and every person's
-- permissions are the clinic's to set; the starter roles are only defaults).
-- A clinic's own version of a starter role. No row: the role's default list in roles.ts.
CREATE TABLE IF NOT EXISTS clinic_role_permissions (
    clinic_id INT UNSIGNED NOT NULL,
    role VARCHAR(24) NOT NULL,
    permissions JSON NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (clinic_id, role),
    CONSTRAINT clinic_role_permissions_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One person's exception to their role: granted = 1 adds the permission, 0 takes it away.
CREATE TABLE IF NOT EXISTS staff_permissions (
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    permission VARCHAR(40) NOT NULL,
    granted TINYINT(1) NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (staff_id, permission),
    KEY staff_permissions_clinic (clinic_id),
    CONSTRAINT staff_permissions_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT staff_permissions_staff_fk FOREIGN KEY (staff_id) REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The notification engine (phase 8.1, decisions/0101).
-- notification_rules: one clinic's own setting for one event (the catalogue's key); no row means the
--   catalogue's default (domain/notifications/events.ts), so a new event works without a migration.
--   roles: the staff roles that receive it; to_doctor: also the doctor the event names;
--   template: the clinic's own wording, null = the catalogue's.
-- notifications: what one staff member was told, shown under «اعلان‌ها». dedupe_key makes a repeat of
--   the same event for the same person a no-op (the worker runs every minute).
CREATE TABLE IF NOT EXISTS notification_rules (
    clinic_id INT UNSIGNED NOT NULL,
    event VARCHAR(60) NOT NULL,
    enabled TINYINT(1) NOT NULL,
    roles JSON NOT NULL,
    to_doctor TINYINT(1) NOT NULL,
    template VARCHAR(200) NULL,
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, event)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    event VARCHAR(60) NOT NULL,
    title VARCHAR(200) NOT NULL,
    body TEXT NULL,
    url VARCHAR(300) NULL,
    dedupe_key VARCHAR(120) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at DATETIME NULL,
    UNIQUE KEY notifications_once (clinic_id, staff_id, dedupe_key),
    KEY notifications_inbox (clinic_id, staff_id, read_at, id),
    CONSTRAINT notifications_staff_fk FOREIGN KEY (staff_id) REFERENCES staff (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

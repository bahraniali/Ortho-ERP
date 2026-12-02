-- «حضور و غیاب» (decisions/0336, phase 4 of the plan of 2026-11-13): staff clock-ins and outs from a ZKTeco device on
-- the clinic's network (read by the clinic bridge, or its USB-drive file uploaded) or from the app on the clinic's own
-- internet; monthly worked time against the weekly hours and leave already kept for scheduling.
-- attendance_settings: one row per clinic; `source` is 'device', 'app' or 'finto'; `networks` lists the addresses the
--   app accepts a clock-in from (JSON); `grace_min` is how late an arrival may be before it counts as late;
--   `finto_token` is the clinic's Finto web-service token, sealed with APP_KEY; `started_on` is the day it was first
--   switched on: an earlier day without punches is not an absence.
-- attendance_people: who a device's user number (or a Finto person id) is; set once per number and source; a Finto
--   person read but not matched yet has no staff_id.
-- attendance_days: Finto's own daily timesheet of a person (Finto computes the day; this app keeps what it said).
-- attendance_punches: each clock-in or out, never deleted: a wrong one is voided with a reason, a missing one is added
--   by a manager with a reason; `ref` names a device's punch once. No fingerprint or face data is ever stored.
CREATE TABLE IF NOT EXISTS attendance_settings (
    clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,
    enabled TINYINT(1) NOT NULL DEFAULT 0,
    source VARCHAR(10) NOT NULL DEFAULT 'device',
    networks TEXT NOT NULL,
    grace_min SMALLINT UNSIGNED NOT NULL DEFAULT 10,
    started_on DATE NULL,
    finto_token TEXT NULL,
    finto_synced_at DATETIME NULL,
    finto_error VARCHAR(200) NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance_people (
    clinic_id INT UNSIGNED NOT NULL,
    source VARCHAR(10) NOT NULL,
    device_user VARCHAR(32) NOT NULL,
    name VARCHAR(120) NULL,
    staff_id INT UNSIGNED NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, source, device_user)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance_punches (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NULL,
    device_user VARCHAR(24) NULL,
    at DATETIME NOT NULL,
    source VARCHAR(10) NOT NULL,
    ref VARCHAR(64) NOT NULL,
    reason VARCHAR(200) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    voided_at DATETIME NULL,
    voided_by INT UNSIGNED NULL,
    void_reason VARCHAR(200) NULL,
    UNIQUE KEY attendance_punches_ref (clinic_id, ref),
    KEY attendance_punches_staff (clinic_id, staff_id, at),
    KEY attendance_punches_unmatched (clinic_id, device_user)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance_days (
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    day DATE NOT NULL,
    expected_min INT UNSIGNED NOT NULL DEFAULT 0,
    worked_min INT UNSIGNED NOT NULL DEFAULT 0,
    short_min INT UNSIGNED NOT NULL DEFAULT 0,
    overtime_min INT UNSIGNED NOT NULL DEFAULT 0,
    leave_min INT UNSIGNED NOT NULL DEFAULT 0,
    absent TINYINT(1) NOT NULL DEFAULT 0,
    holiday TINYINT(1) NOT NULL DEFAULT 0,
    synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, staff_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

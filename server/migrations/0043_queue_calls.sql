-- The doctor's queue (phase 1.4, decisions/0052): the assistant calls the doctor to a seated visit;
-- a doctor takes the call and finishes it. A visit may call the doctor more than once (a check after
-- the wires, then the final look), one call open at a time. Rows are never deleted.
-- status: waiting | with_doctor | done | cancelled.
CREATE TABLE IF NOT EXISTS queue_calls (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    visit_id INT UNSIGNED NOT NULL,
    clinician_id INT UNSIGNED NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'waiting',
    note VARCHAR(200) NULL,
    called_at DATETIME NOT NULL,
    called_by INT UNSIGNED NULL,
    started_at DATETIME NULL,
    started_by INT UNSIGNED NULL,
    ended_at DATETIME NULL,
    ended_by INT UNSIGNED NULL,
    open_visit_id INT UNSIGNED AS (IF(status IN ('waiting', 'with_doctor'), visit_id, NULL)) PERSISTENT,
    UNIQUE KEY queue_calls_open_visit (open_visit_id),
    KEY queue_calls_clinic (clinic_id, status, called_at),
    KEY queue_calls_visit (visit_id),
    CONSTRAINT queue_calls_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT queue_calls_visit_fk FOREIGN KEY (visit_id) REFERENCES visits (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

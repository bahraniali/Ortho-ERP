-- The visit day (phase 1, decisions/0049): a visit is the patient's presence in the clinic, kept apart
-- from the appointment that booked the time. A walk-in or an emergency has a visit and no appointment.
-- kind: scheduled | walk_in | emergency; status: open | done | cancelled.
CREATE TABLE IF NOT EXISTS visits (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    appointment_id INT UNSIGNED NULL,
    kind VARCHAR(12) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'open',
    day DATE NOT NULL,
    clinician_id INT UNSIGNED NULL,
    reason VARCHAR(300) NULL,
    arrived_at DATETIME NOT NULL,
    ended_at DATETIME NULL,
    end_reason VARCHAR(300) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY visits_appointment (appointment_id),
    KEY visits_day (clinic_id, day, status),
    KEY visits_patient (patient_id, arrived_at),
    CONSTRAINT visits_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT visits_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id),
    CONSTRAINT visits_appointment_fk FOREIGN KEY (appointment_id) REFERENCES appointments (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

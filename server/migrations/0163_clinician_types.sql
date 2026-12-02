-- Which visit types each doctor takes (decisions/0194). A doctor with no row takes every type, so
-- clinics that never set this keep booking as before; once one row exists the doctor is offered
-- only for the listed types, in the booking sheet and in the slot engine.
CREATE TABLE IF NOT EXISTS clinician_types (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    appointment_type_id INT UNSIGNED NOT NULL,
    UNIQUE KEY clinician_types_pair (clinic_id, staff_id, appointment_type_id),
    CONSTRAINT clinician_types_staff_fk FOREIGN KEY (staff_id) REFERENCES staff (id),
    CONSTRAINT clinician_types_type_fk FOREIGN KEY (appointment_type_id) REFERENCES appointment_types (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

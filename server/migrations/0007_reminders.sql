-- Appointment reminders sent through Ortho Core (decisions/0008, roadmap phase 1.4).
-- One row per appointment, reminder offset and start time: the unique key is the claim that
-- stops two workers (or two ticks) from sending the same reminder; a moved visit gets new rows.
CREATE TABLE IF NOT EXISTS appointment_reminders (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    appointment_id INT UNSIGNED NOT NULL,
    before_hours SMALLINT UNSIGNED NOT NULL,
    starts_at TIMESTAMP NOT NULL,
    status VARCHAR(16) NOT NULL,
    core_message_id CHAR(36) NULL,
    error VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY reminder_once (appointment_id, before_hours, starts_at),
    KEY reminders_clinic (clinic_id, created_at)
);

-- The patient answered a reminder with «می‌آیم».
ALTER TABLE appointments
    ADD COLUMN IF NOT EXISTS patient_confirmed_at TIMESTAMP NULL AFTER override_reason;

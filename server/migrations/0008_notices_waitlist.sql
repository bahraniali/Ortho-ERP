-- Patient notices and the waitlist (roadmap phase 1.5, decisions/0009).

-- Messages to patients about their visits, written in the same transaction as the change they
-- report and sent by the worker through Ortho Core. The key makes each notice unique per clinic,
-- so a retried request or a second worker never sends it twice.
CREATE TABLE IF NOT EXISTS patient_notices (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    appointment_id INT UNSIGNED NULL,
    kind VARCHAR(24) NOT NULL,
    notice_key VARCHAR(96) NOT NULL,
    channel VARCHAR(8) NOT NULL,
    text VARCHAR(600) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'queued',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    core_message_id CHAR(36) NULL,
    error VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TIMESTAMP NULL,
    UNIQUE KEY notice_once (clinic_id, notice_key),
    KEY notices_queue (status, created_at),
    KEY notices_appointment (appointment_id)
);

-- Patients who want an earlier or any visit of a type. `replaces_appointment_id` is the visit
-- they already hold: accepting an offer moves it instead of booking a second one.
CREATE TABLE IF NOT EXISTS waitlist_entries (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    appointment_type_id INT UNSIGNED NOT NULL,
    clinician_id INT UNSIGNED NULL,
    stage_instance_id INT UNSIGNED NULL,
    replaces_appointment_id INT UNSIGNED NULL,
    earliest_day DATE NOT NULL,
    latest_day DATE NOT NULL,
    priority TINYINT UNSIGNED NOT NULL DEFAULT 0,
    note VARCHAR(300) NULL,
    source VARCHAR(8) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'waiting',
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY waitlist_match (clinic_id, status, appointment_type_id, earliest_day),
    KEY waitlist_patient (patient_id, status)
);

-- A freed visit time that the waitlist may fill: one row per cancelled or expired appointment.
CREATE TABLE IF NOT EXISTS waitlist_openings (
    appointment_id INT UNSIGNED PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'open',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY openings_open (status, clinic_id)
);

-- One offer of one opening to one waitlist entry; never offered twice to the same entry.
CREATE TABLE IF NOT EXISTS waitlist_offers (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    opening_id INT UNSIGNED NOT NULL,
    entry_id INT UNSIGNED NOT NULL,
    starts_at TIMESTAMP NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'open',
    appointment_id INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    answered_at TIMESTAMP NULL,
    UNIQUE KEY offer_once (opening_id, entry_id),
    KEY offers_open (status, expires_at)
);

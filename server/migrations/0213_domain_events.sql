-- Domain events (decisions/0266, owner's go 2026-11-08): the function that owns a change (a treatment started or
-- stopped, a visit missed, a payment received, an invoice issued, a lead converted) writes one row here in the same
-- transaction as the change, and one delivery row per consumer that listens to its type. The worker hands each
-- pending delivery to its consumer; a consumer that already handled an event does nothing the second time, and a
-- delivery that failed 8 times is `dead` and shown in the health report instead of retried for ever.
-- Payloads carry ids, amounts and codes only, never names, mobiles or clinical text.
CREATE TABLE IF NOT EXISTS domain_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    type VARCHAR(48) NOT NULL,
    subject_type VARCHAR(32) NOT NULL,
    subject_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NULL,
    payload JSON NOT NULL,
    occurred_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_by INT UNSIGNED NULL,
    KEY domain_events_type (clinic_id, type, id),
    KEY domain_events_patient (clinic_id, patient_id, id),
    KEY domain_events_subject (clinic_id, subject_type, subject_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS event_deliveries (
    event_id BIGINT UNSIGNED NOT NULL,
    consumer VARCHAR(48) NOT NULL,
    clinic_id INT UNSIGNED NOT NULL,
    status ENUM('pending','done','dead') NOT NULL DEFAULT 'pending',
    attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    next_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_error VARCHAR(255) NULL,
    done_at TIMESTAMP NULL,
    PRIMARY KEY (consumer, event_id),
    KEY event_deliveries_due (status, next_at),
    KEY event_deliveries_clinic (clinic_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

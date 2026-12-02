-- Notification channels (phase 8.2, decisions/0102).
-- notification_rules: to_patient (patient events only), staff_message (staff also get it by Bale or
--   SMS), patient_channel (auto | message | app, events.ts PATIENT_CHANNELS), param (the event's
--   number, e.g. days before an installment; null = the catalogue's).
-- notifications: a row is now one recipient on one channel. recipient is 's:<staff id>' or
--   'p:<patient id>' so the once-per-key rule also holds for patients; channel in_app (the clinic
--   app's list, status done), msg (Bale or SMS through Core) or app (the patient app's chat), the last
--   two queued for the worker.
-- patients.notify_channel: the patient's own choice (app | message), recorded by staff; null = the
--   clinic's rule.
ALTER TABLE notification_rules
    ADD COLUMN to_patient TINYINT(1) NOT NULL DEFAULT 0 AFTER to_doctor,
    ADD COLUMN staff_message TINYINT(1) NOT NULL DEFAULT 0 AFTER to_patient,
    ADD COLUMN patient_channel VARCHAR(8) NOT NULL DEFAULT 'auto' AFTER staff_message,
    ADD COLUMN param SMALLINT NULL AFTER patient_channel;

ALTER TABLE notifications
    MODIFY staff_id INT UNSIGNED NULL,
    ADD COLUMN patient_id INT UNSIGNED NULL AFTER staff_id,
    ADD COLUMN recipient VARCHAR(24) NOT NULL DEFAULT '' AFTER patient_id,
    ADD COLUMN channel VARCHAR(8) NOT NULL DEFAULT 'in_app' AFTER event,
    ADD COLUMN status VARCHAR(8) NOT NULL DEFAULT 'done' AFTER channel,
    ADD COLUMN attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER read_at,
    ADD COLUMN sent_at DATETIME NULL AFTER attempts,
    ADD COLUMN failure VARCHAR(60) NULL AFTER sent_at,
    ADD CONSTRAINT notifications_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id),
    ADD KEY notifications_queue (status, id);

UPDATE notifications SET recipient = CONCAT('s:', staff_id);

ALTER TABLE notifications
    DROP INDEX notifications_once,
    ADD UNIQUE KEY notifications_once (clinic_id, recipient, channel, dedupe_key);

ALTER TABLE patients ADD COLUMN notify_channel VARCHAR(8) NULL AFTER app_finished_at;

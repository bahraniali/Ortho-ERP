-- «عکس از سنسور» (decisions/0338, phase 6 of the plan of 2026-11-13): a periapical sensor's image goes straight into the
-- patient's record when a person started a capture for that patient on the bridge computer the sensor's software
-- saves to. Any brand works the same way (Carestream, Vatech, Dexis, Sopix…): its software saves each image into the
-- folder «پل مطب» watches (decisions/0120); a portable unit's images taken away from the network arrive later and wait
-- in «مدارک بی‌پرونده» as before.
-- capture_sessions: one open at a time per bridge device; closed by the person or after 15 minutes without an image.
-- inbox_files.capture_session_id: the capture an image arrived in, so the person sees it come in and an image that
--   could not be filed stays in the inbox with its reason.
CREATE TABLE IF NOT EXISTS capture_sessions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    device_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    kind VARCHAR(40) NOT NULL,
    started_by INT UNSIGNED NOT NULL,
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at DATETIME NULL,
    KEY capture_sessions_device (clinic_id, device_id, closed_at),
    KEY capture_sessions_patient (clinic_id, patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE inbox_files ADD COLUMN IF NOT EXISTS capture_session_id INT UNSIGNED NULL;
ALTER TABLE inbox_files ADD COLUMN IF NOT EXISTS capture_error VARCHAR(200) NULL;

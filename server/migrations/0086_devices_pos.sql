-- «دستگاه‌های مطب» and the card reader (phase 11.1, decisions/0116).
-- A device is a small program on one of the clinic's computers (the clinic's bridge) that holds a
-- key: it reaches the clinic server, never the other way round, so nothing on the clinic's network
-- has to be opened. Only the key's SHA-256 is stored; the key is shown once.
CREATE TABLE IF NOT EXISTS clinic_devices (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(80) NOT NULL,
    -- JSON list of what it may do: pos (card reader), folder (folder sync, phase 11.5).
    abilities VARCHAR(200) NOT NULL,
    key_hash CHAR(64) NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TIMESTAMP NULL,
    revoked_at TIMESTAMP NULL,
    UNIQUE KEY clinic_devices_key (key_hash),
    KEY clinic_devices_clinic (clinic_id),
    CONSTRAINT clinic_devices_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- An amount the desk sent to a card reader, until the bridge says how it went.
-- pending → sent (the bridge took it) → paid | failed; cancelled or expired before it is paid.
-- A late «paid» is still recorded: the money was taken.
CREATE TABLE IF NOT EXISTS pos_requests (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    device_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    appointment_id INT UNSIGNED NULL,
    installment_id INT UNSIGNED NULL,
    request_key CHAR(36) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'pending',
    requested_by INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    picked_at TIMESTAMP NULL,
    finished_at TIMESTAMP NULL,
    failure VARCHAR(120) NULL,
    payment_id INT UNSIGNED NULL,
    UNIQUE KEY pos_requests_key (clinic_id, request_key),
    KEY pos_requests_device (device_id, status),
    CONSTRAINT pos_requests_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT pos_requests_device_fk FOREIGN KEY (device_id) REFERENCES clinic_devices (id),
    CONSTRAINT pos_requests_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

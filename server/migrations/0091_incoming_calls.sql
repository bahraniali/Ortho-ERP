-- «شناسهٔ تماس‌گیرنده» (phase 11.7, decisions/0122): each call the clinic's phone system reported, so
-- the desk sees who is calling. Kept 30 days (domain/devices/calls.ts prunes), only the number: who it
-- belongs to is looked up when shown, so a corrected record shows correctly.
CREATE TABLE IF NOT EXISTS incoming_calls (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    device_id INT UNSIGNED NOT NULL,
    number VARCHAR(20) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY incoming_calls_clinic (clinic_id, id),
    CONSTRAINT incoming_calls_device_fk FOREIGN KEY (device_id) REFERENCES clinic_devices (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pictures of a patient's current chart drawn by a browser (decisions/0326): a patient whose chart was never saved
-- in the odontogram, or whose save has later sessions on top, has no saved picture, and the server cannot draw one.
-- The first browser that draws it keeps it here, keyed by `stamp` (SHA-256 of the chart it drew), one row per view,
-- so letters and lab slips print the chart, not the old arch. A row whose stamp no longer matches is never shown.
-- `picture`: cleaned by lib/svg.ts and sealed.
CREATE TABLE IF NOT EXISTS tooth_chart_pictures (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    view VARCHAR(10) NOT NULL,
    stamp CHAR(64) NOT NULL,
    picture MEDIUMTEXT NOT NULL,
    drawn_by INT UNSIGNED NULL,
    drawn_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY tooth_chart_pictures_view (clinic_id, patient_id, view),
    CONSTRAINT tooth_chart_pictures_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

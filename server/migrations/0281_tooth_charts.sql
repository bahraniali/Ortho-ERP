-- The odontogram (decisions/0322, owner's go 2026-11-12): each save of a patient's chart is a new row, never
-- changed afterwards, so the chart keeps its history like tooth_findings did (decisions/0118).
-- `payload`: the chart in React Advanced Odontogram's format (teeth, restorations, perio probing), JSON, sealed.
-- `picture` / `perio_picture`: the two views as the browser drew them, cleaned by lib/svg.ts and sealed; shown
--   while no signed session or finding has come after the row (else the browser draws them again).
-- tooth_findings stays as it was: its rows are read into the first chart (domain/clinical/odontogramMapping.ts).
CREATE TABLE IF NOT EXISTS tooth_charts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    payload MEDIUMTEXT NOT NULL,
    picture MEDIUMTEXT NULL,
    perio_picture MEDIUMTEXT NULL,
    recorded_by INT UNSIGNED NULL,
    recorded_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY tooth_charts_patient (clinic_id, patient_id, id),
    CONSTRAINT tooth_charts_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Treatment bundles («دور درمان», decisions/0199): the patient file's unit. A bundle is one episode of
-- care like an invoice with one or many items (patient_treatments), from start to close, with its own
-- money. An orthodontic (periodic) treatment is always a bundle of its own; other treatments go to the
-- patient's one open general bundle (owner's decisions 2026-11-01).
CREATE TABLE IF NOT EXISTS treatment_bundles (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    kind VARCHAR(10) NOT NULL,
    -- null = the default title: the patient's name and the first day (owner 2026-11-01).
    title VARCHAR(160) NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'open',
    opened_on DATE NOT NULL,
    closed_at TIMESTAMP NULL,
    closed_by INT UNSIGNED NULL,
    close_note VARCHAR(300) NULL,
    -- The treatment a periodic bundle was made for.
    source_treatment_id INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY treatment_bundles_patient (clinic_id, patient_id, status),
    CONSTRAINT treatment_bundles_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE patient_treatments ADD COLUMN bundle_id INT UNSIGNED NULL AFTER patient_id, ADD KEY patient_treatments_bundle (bundle_id);

-- Existing records: each orthodontic treatment (not the consultation) becomes its own periodic bundle.
INSERT INTO treatment_bundles (clinic_id, patient_id, kind, status, opened_on, closed_at, source_treatment_id)
SELECT t.clinic_id, t.patient_id, 'periodic', IF(t.status = 'active', 'open', 'closed'), DATE(t.started_at), IF(t.status = 'active', NULL, COALESCE(t.ended_at, t.started_at)), t.id
FROM patient_treatments t JOIN services s ON s.id = t.service_id
WHERE s.category = 'ortho' AND s.code <> 'consultation';
UPDATE patient_treatments t JOIN treatment_bundles b ON b.source_treatment_id = t.id SET t.bundle_id = b.id;

-- Every other treatment of a patient goes into one general bundle, open while any of them is.
INSERT INTO treatment_bundles (clinic_id, patient_id, kind, status, opened_on, closed_at)
SELECT t.clinic_id, t.patient_id, 'general', IF(SUM(t.status = 'active') > 0, 'open', 'closed'), DATE(MIN(t.started_at)), IF(SUM(t.status = 'active') > 0, NULL, MAX(COALESCE(t.ended_at, t.started_at)))
FROM patient_treatments t WHERE t.bundle_id IS NULL GROUP BY t.clinic_id, t.patient_id;
UPDATE patient_treatments t JOIN treatment_bundles b ON b.patient_id = t.patient_id AND b.clinic_id = t.clinic_id AND b.kind = 'general' SET t.bundle_id = b.id WHERE t.bundle_id IS NULL;

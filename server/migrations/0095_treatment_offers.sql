-- «پیشنهاد درمان» (pricing stage 2, decisions/0132): what the clinic offered a patient for one service:
-- the levels on offer, the level and extras chosen, a discount and the plan, on the service version
-- it was priced with. A discount above the maker's role cap waits for someone whose cap covers it.
-- Starting the treatment from an offer freezes its prices on the treatment (`patient_treatments.price`),
-- so later price changes never reach a running treatment.
CREATE TABLE IF NOT EXISTS treatment_offers (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NOT NULL,
    service_version_id INT UNSIGNED NOT NULL,
    choice JSON NOT NULL,
    discount BIGINT UNSIGNED NOT NULL DEFAULT 0,
    discount_reason VARCHAR(300) NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'open',
    approved_by INT UNSIGNED NULL,
    approved_at TIMESTAMP NULL,
    valid_until DATE NOT NULL,
    treatment_id INT UNSIGNED NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY treatment_offers_patient (clinic_id, patient_id, id),
    KEY treatment_offers_status (clinic_id, status),
    CONSTRAINT treatment_offers_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id),
    CONSTRAINT treatment_offers_version_fk FOREIGN KEY (service_version_id) REFERENCES service_versions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE patient_treatments ADD COLUMN IF NOT EXISTS offer_id INT UNSIGNED NULL;
ALTER TABLE patient_treatments ADD COLUMN IF NOT EXISTS price JSON NULL;

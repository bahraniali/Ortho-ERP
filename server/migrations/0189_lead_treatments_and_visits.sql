-- What a consultation is about and the visit it is booked for (decisions/0233, owner's card 2026-11-03).
-- lead_services: the treatments the person asked about. A lead becomes «شروع درمان» only when one of them,
--   or a treatment of the same category, starts; a lead with none listed (every lead made before this) is
--   closed by any treatment, as before.
-- appointments.lead_id: the consultation visit booked for a lead, so booking, cancelling and finishing it move
--   the lead along, for a former patient as well as for a newcomer.
CREATE TABLE IF NOT EXISTS lead_services (
    lead_id INT UNSIGNED NOT NULL,
    clinic_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NOT NULL,
    PRIMARY KEY (lead_id, service_id),
    KEY lead_services_clinic (clinic_id, service_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE appointments ADD COLUMN lead_id INT UNSIGNED NULL AFTER stage_instance_id, ADD INDEX appointments_lead (lead_id);

-- «مشاورهٔ این درمان» (decisions/0308, owner's decision 2026-11-10): each treatment may set the visit its
-- consultation is booked with, the fee of that consultation and the documents needed before it is booked (e.g. an
-- OPG for an implant, none for bleaching). A treatment without a row keeps the clinic's defaults: the `consult`
-- visit type, its fee and the policy `consultee.documents`. Not versioned: it is read only when a consultation is
-- booked, never by a running treatment.
CREATE TABLE IF NOT EXISTS service_consultations (
    service_id INT UNSIGNED NOT NULL PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    -- NULL: the clinic's `consult` visit type.
    appointment_type_id INT UNSIGNED NULL,
    -- Rials; NULL: the visit type's own fee.
    fee BIGINT UNSIGNED NULL,
    -- Document kinds needed before the consultation (JSON array of codes); empty = none.
    documents JSON NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY service_consultations_clinic (clinic_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The fee quoted when the visit was booked, when a treatment's consultation set one (rials). NULL: the visit type's
-- fee, as for every visit booked before this column. Read by the visit's charge and its balance.
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS fee BIGINT UNSIGNED NULL AFTER appointment_type_id;

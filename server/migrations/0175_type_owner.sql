-- Appointment types belong to a treatment (decisions/0209, owner's choice 2026-11-02 10:49Z «مال درمان»):
-- a type made for one treatment is edited on that treatment's page. A type no treatment owns
-- (service_id NULL) is a general one («نوبت‌های عمومی»: consultation, emergency…) that any treatment may
-- use. The code stays the link processes and definitions use, so nothing that books changes.
ALTER TABLE appointment_types ADD COLUMN service_id INT UNSIGNED NULL AFTER clinic_id,
    ADD CONSTRAINT appointment_types_service_fk FOREIGN KEY (service_id) REFERENCES services (id);

-- A type that exactly one treatment's published definition lists becomes that treatment's; a type
-- several list, or none, stays general.
UPDATE appointment_types t
SET t.service_id = (
    SELECT MIN(s.id)
    FROM services s
    JOIN service_versions v ON v.id = s.current_version_id
    WHERE s.clinic_id = t.clinic_id
      AND JSON_CONTAINS(JSON_EXTRACT(v.definition, '$.appointment_types'), JSON_QUOTE(t.code))
    HAVING COUNT(*) = 1
);

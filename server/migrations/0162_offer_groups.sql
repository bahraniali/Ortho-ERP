-- Multi-service offers (phase 7.2, decisions/0190): offers made together for one patient share a
-- group, the id of the group's first offer, so the record and the patient app show them as one
-- offer with one total. Each offer stays its own row: its own service, level, discount and plan,
-- and it starts its own treatment.
ALTER TABLE treatment_offers ADD COLUMN group_id INT UNSIGNED NULL AFTER patient_id, ADD KEY treatment_offers_group (clinic_id, group_id);

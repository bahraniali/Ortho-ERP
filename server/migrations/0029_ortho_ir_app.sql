-- The «ارتو» section: the doctor's Ortho.ir panel inside the clinic (decisions/0032, phase 3).
-- users.doctor_kind: what Ortho Core says the person is (orthodontist, resident or NULL), copied at
-- each sign-in through Core. Residents have no Ortho.ir page (Ortho.ir is closed to them, Core's
-- decisions/0010), so the section says so without asking Ortho.ir.
ALTER TABLE users ADD COLUMN IF NOT EXISTS doctor_kind VARCHAR(16) NULL AFTER core_linked_at;

-- external_visits.lead_code: Ortho.ir's lead code (e.g. ORTHO-2041) a webhook visit belongs to.
-- A lead brought over from Ortho.ir's lead list and a visit from its webhook are then one «سرنخ».
ALTER TABLE external_visits ADD COLUMN IF NOT EXISTS lead_code VARCHAR(40) NULL AFTER external_id;
ALTER TABLE external_visits ADD INDEX IF NOT EXISTS external_visits_lead_code (clinic_id, lead_code);

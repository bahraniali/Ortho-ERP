-- A consultation for someone who is already a patient of the clinic (decisions/0234, owner's ask 2026-11-03):
-- e.g. orthodontics done, now asking about cosmetic work. Kept on the lead when it is opened, because the
-- record's file number alone cannot tell it later: a newcomer gets one when their first treatment starts.
ALTER TABLE leads ADD COLUMN former_patient TINYINT(1) NOT NULL DEFAULT 0 AFTER patient_id;

-- Leads opened for a patient who already had a file number when the lead was made.
UPDATE leads l JOIN patients p ON p.id = l.patient_id
SET l.former_patient = 1
WHERE p.file_no IS NOT NULL AND p.became_patient_at IS NOT NULL AND p.became_patient_at < l.created_at;

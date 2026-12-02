-- «درمان همراه» and the patient's own path (decisions/0312, owner's go 2026-11-11).
-- patient_treatments.parent_treatment_id: the treatment that started this one as its companion (photography at the
--   start and end of orthodontics, a scaling the doctor added mid-treatment); NULL for every treatment started alone.
-- patient_treatments.parent_stage_instance_id: the «درمان همراه» stage that started it (NULL when the doctor added it
--   to a running treatment by hand); one companion per stage visit.
-- patient_treatments.holds_parent: 1 while the parent's visits must wait for it («ارتودنسی منتظر بماند»).
-- process_versions.version_no becomes a signed INT: a patient's own path is a row with status `personal` and a negative
--   number (-1, -2…), so it is never a process's current, latest or published version; positive numbers are unchanged.
-- Only adds columns and widens one: no row is rewritten.
ALTER TABLE patient_treatments
    ADD COLUMN IF NOT EXISTS parent_treatment_id INT UNSIGNED NULL AFTER bundle_id,
    ADD COLUMN IF NOT EXISTS parent_stage_instance_id INT UNSIGNED NULL AFTER parent_treatment_id,
    ADD COLUMN IF NOT EXISTS holds_parent TINYINT(1) NOT NULL DEFAULT 0 AFTER parent_stage_instance_id,
    ADD INDEX IF NOT EXISTS patient_treatments_parent (parent_treatment_id),
    ADD UNIQUE INDEX IF NOT EXISTS patient_treatments_parent_stage (parent_stage_instance_id);

ALTER TABLE process_versions MODIFY version_no INT NOT NULL;

-- One app account per patient record in a clinic (decisions/0389, owner's go 2026-12-18; identity audit: the lab used
-- to key an account on the patient's and the doctor's mobiles, so two children of one parent got the same account and
-- the bridge picked whichever record came first).
-- `app_link_conflict` is 0 for a sound link; for every record that already shares its app account with another record
-- of the same clinic it is set to the record's own id, which keeps the unique key below true without changing or
-- deleting any link. Such a link signs no one in through the bridge (http/appApi.ts) and the patient page asks staff
-- to detach and attach again; nothing is removed here.
ALTER TABLE patients
    ADD COLUMN IF NOT EXISTS app_link_conflict INT UNSIGNED NOT NULL DEFAULT 0 AFTER app_account_id;

UPDATE patients p
    JOIN (
        SELECT clinic_id, app_account_id FROM patients
        WHERE app_account_id IS NOT NULL
        GROUP BY clinic_id, app_account_id
        HAVING COUNT(*) > 1
    ) shared ON shared.clinic_id = p.clinic_id AND shared.app_account_id = p.app_account_id
    SET p.app_link_conflict = p.id;

ALTER TABLE patients
    ADD UNIQUE INDEX IF NOT EXISTS patients_app_link (clinic_id, app_account_id, app_link_conflict);

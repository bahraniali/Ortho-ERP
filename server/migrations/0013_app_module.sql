-- The «اپ بیمار» module (ORTHO Lab's patient app, docs/lab-api.md).
-- clinics.modules: JSON { "app": boolean, "lab": boolean }; NULL means the defaults (app on when LAB_DRIVER is not off, lab off).
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS modules TEXT NULL AFTER card_holder;

-- A patient attached to the app: the lab's account id, the clinician whose mobile the lab keys the patient on,
-- the treatment type the plan was written for, and when the link was made.
ALTER TABLE patients
    ADD COLUMN IF NOT EXISTS app_account_id BIGINT NULL AFTER lab_patient_ref,
    ADD COLUMN IF NOT EXISTS app_doctor_user_id BIGINT NULL AFTER app_account_id,
    ADD COLUMN IF NOT EXISTS app_treatment_type VARCHAR(16) NULL AFTER app_doctor_user_id,
    ADD COLUMN IF NOT EXISTS app_attached_at TIMESTAMP NULL AFTER app_treatment_type;

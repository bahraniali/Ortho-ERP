-- Two per-person clinic choices (owner's decisions 2026-12-18):
-- - `last_clinic_id`: the clinic the person worked in last; sign-in opens it instead of the alphabetically first
--   (decisions/0388).
-- - `ortho_ir_main_clinic_id`: «مطب اصلی», the one clinic that receives the enquiries patients send to this doctor's
--   own office on Ortho.ir (D4, decisions/0393); empty means the doctor's first clinic by creation.
-- No foreign keys: a clinic that goes away or a membership that ends simply falls back to the default.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS last_clinic_id INT UNSIGNED NULL,
    ADD COLUMN IF NOT EXISTS ortho_ir_main_clinic_id INT UNSIGNED NULL;

-- An Ortho.ir doctor's free clinic (decisions/0384, owner's decision 2026-12-17: «به پزشک ارتو ایرانی که کلینیک ندارد،
-- کلینیک سبک رایگان بدهیم؟ بله، رایگان»): when set, the `ortho_ir` module is on at no charge whatever Core answers,
-- as `lab_free_at` does for the lab (decisions/0035). The doctor's Ortho.ir id is kept so a second arrival finds the
-- same clinic.
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS ortho_ir_free_at DATETIME NULL,
    ADD COLUMN IF NOT EXISTS ortho_ir_doctor_id VARCHAR(64) NULL,
    ADD UNIQUE INDEX IF NOT EXISTS clinics_ortho_ir_doctor (ortho_ir_doctor_id);

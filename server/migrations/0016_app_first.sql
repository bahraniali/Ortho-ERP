-- Clinics that started from the web sign-up begin with the patient app only (owner's scenario
-- 2026-10-25, decisions/0017): the full clinic (calendar, payments, services, processes) opens
-- with the «مطب کامل» module from Ortho Core. Existing clinics keep everything (0 = full clinic).
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS app_first TINYINT(1) NOT NULL DEFAULT 0 AFTER modules;

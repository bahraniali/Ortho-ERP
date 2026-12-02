-- The clinic's busy times sent to Ortho.ir (decisions/0350, owner's decision 2026-11-15): what was last sent (a
-- SHA-256 of the busy intervals, never the times themselves) and when, so the worker sends again only when the
-- calendar changed or the refresh is due. Times only ever leave the clinic; no patient data is kept or sent.
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS ortho_ir_busy_hash CHAR(64) NULL,
    ADD COLUMN IF NOT EXISTS ortho_ir_busy_at DATETIME NULL;

-- Sensitive patient fields are stored encrypted (src/lib/crypto.ts). The national code gets a
-- keyed hash for exact search and per-clinic uniqueness; existing rows are sealed at startup.
ALTER TABLE patients MODIFY national_code TEXT NULL;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS national_code_hash CHAR(64) NULL AFTER national_code;
ALTER TABLE patients DROP INDEX IF EXISTS patients_national_code;
ALTER TABLE patients ADD UNIQUE INDEX IF NOT EXISTS patients_national_code_hash (clinic_id, national_code_hash)

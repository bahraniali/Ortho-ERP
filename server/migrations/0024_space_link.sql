-- A doctor's link to their Ortho Space account (owner's scenario S8, decisions/0027).
-- Space asks for the doctor by mobile and the member confirms there; the clinic records which
-- Space member the person linked, so Space can show the doctor's basic clinic details.
-- On users, not per clinic: the link belongs to the person, whatever clinics they work in.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS space_user_id BIGINT UNSIGNED NULL,
    ADD COLUMN IF NOT EXISTS space_username VARCHAR(80) NULL,
    ADD COLUMN IF NOT EXISTS space_linked_at DATETIME NULL,
    ADD UNIQUE INDEX IF NOT EXISTS users_space_user_unique (space_user_id);

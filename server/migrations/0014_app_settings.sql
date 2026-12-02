-- Which ORTHO Lab modules a clinic has turned on: JSON {app: boolean, lab: boolean}; NULL means both off.
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS modules TEXT NULL;

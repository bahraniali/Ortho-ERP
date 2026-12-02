-- A doctor's specialty (decisions/0195): shown on «پزشکان» and in the booking sheet, and used to split a
-- letter by specialty (phase 5). One of SPECIALTIES in domain/scheduling/doctorProfiles.ts; null = not set.
ALTER TABLE staff ADD COLUMN specialty VARCHAR(16) NULL AFTER title;

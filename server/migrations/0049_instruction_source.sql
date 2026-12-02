-- Instructions written from signed clinical actions (phase 2.7, decisions/0063). `source` names the
-- care topic a signed action wrote the row for (braces, wire, elastic, aligner, retainer, tad); a later
-- signature on the same topic replaces it, so the patient never reads two elastic instructions. NULL
-- is a row the staff wrote by hand or copied from a template: never replaced by a signature.
ALTER TABLE patient_instructions ADD COLUMN IF NOT EXISTS source VARCHAR(20) NULL AFTER body;

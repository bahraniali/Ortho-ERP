-- Tele-exam photos from the patient app saved into the record's documents (owner's scenario S7,
-- decisions/0022). source_ref names where a file came from (`app-photo:<lab photo id>`), so a photo
-- is saved once however often its set is reviewed.
ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS source_ref VARCHAR(64) NULL AFTER source,
    ADD UNIQUE INDEX IF NOT EXISTS documents_source_ref (clinic_id, source_ref);

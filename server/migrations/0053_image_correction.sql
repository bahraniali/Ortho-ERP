-- Automatic image correction (phase 3.7, decisions/0070; Core's kit decisions/0030).
-- correction: queued (waiting for the worker) | ready (a corrected copy waits for a person) |
--   accepted | rejected | none (nothing to correct) | failed; NULL for a PDF or a record without a file.
-- corrected_path: the corrected copy, sealed like every file; on «پذیرفتن» it becomes file_path and
--   the file as it arrived moves to original_path. Neither copy is ever deleted.
-- correction_steps: what the copy changed, as the kit's step codes, comma separated.
ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS correction VARCHAR(10) NULL AFTER original_path,
    ADD COLUMN IF NOT EXISTS corrected_path VARCHAR(255) NULL AFTER correction,
    ADD COLUMN IF NOT EXISTS correction_steps VARCHAR(120) NULL AFTER corrected_path,
    ADD INDEX IF NOT EXISTS documents_correction (correction);

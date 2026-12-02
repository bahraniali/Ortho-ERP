-- Reading the text of unfiled pages (phase 3.8, decisions/0071; Core's kit decisions/0031).
-- ocr: queued (waiting for the worker) | done (read; a suggestion may have been written) | none
--   (nothing found to suggest from) | failed | skipped (no longer waiting, or a cover sheet decided
--   first); NULL for a PDF.
-- ocr_reason: what the suggestion rests on, as codes (national_code, mobile, kind), comma separated.
--   The text itself is never kept: it is a patient's, and only the suggestion is needed.
ALTER TABLE inbox_files
    ADD COLUMN IF NOT EXISTS ocr VARCHAR(10) NULL AFTER confidence,
    ADD COLUMN IF NOT EXISTS ocr_reason VARCHAR(60) NULL AFTER ocr,
    ADD INDEX IF NOT EXISTS inbox_files_ocr (ocr);

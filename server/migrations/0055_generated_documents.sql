-- Documents the system writes from a template and the record's data (phase 3.9, decisions/0072).
-- template: which template and version wrote it (`payment_receipt@1`); NULL for every other document.
-- generated_data: the data it was written from, sealed JSON, so the document can always be explained
--   even after the record changes; the written file (HTML, sealed like every file) never changes.
-- supersedes_id: a newer issue of the same document points at the one it replaces; both are kept.
ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS template VARCHAR(40) NULL AFTER source_ref,
    ADD COLUMN IF NOT EXISTS generated_data MEDIUMTEXT NULL AFTER template,
    ADD COLUMN IF NOT EXISTS supersedes_id INT UNSIGNED NULL AFTER generated_data;

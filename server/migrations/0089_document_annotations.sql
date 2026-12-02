-- The scan viewer's rulers and notes (phase 11.4, decisions/0119): one row per DICOM or STL document,
-- replaced as a whole on each save. The file itself is never changed: what was measured lives here.
CREATE TABLE IF NOT EXISTS document_annotations (
    document_id INT UNSIGNED NOT NULL PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    -- Sealed JSON: a list of rulers and notes in the file's own coordinates.
    data MEDIUMTEXT NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY document_annotations_clinic (clinic_id),
    CONSTRAINT document_annotations_document_fk FOREIGN KEY (document_id) REFERENCES documents (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

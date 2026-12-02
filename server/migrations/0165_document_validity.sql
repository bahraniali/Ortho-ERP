-- How long a document of a kind serves a new treatment (decisions/0197): 'always', 'treatment' (each
-- treatment needs its own) or a number of months before the treatment starts. NULL keeps the catalogue's
-- default (DEFAULT_VALIDITY in domain/patients/documentCatalogue.ts).
ALTER TABLE document_kinds ADD COLUMN validity VARCHAR(10) NULL AFTER hidden;

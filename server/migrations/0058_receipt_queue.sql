-- Receipts waiting to become payments (phase 4.3, decisions/0075). A document of kind
-- `payment_receipt` that no payment points at (payments.receipt_document_id) waits on «پرداخت‌ها» until
-- reception records the payment it shows or sets it aside. Whatever brought it: the patient app, a
-- scan filed from the inbox, an upload.
-- receipt_read: the worker's reading of the picture (done, none, failed, skipped for a PDF); NULL waits.
-- receipt_hint: what it read (amount in rials, tracking code, last four card digits), JSON. Only these
--   fields are kept, never the page's text.
-- receipt_dismissed_*: set aside by a person, with why; the document itself stays.
ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS receipt_read VARCHAR(8) NULL AFTER supersedes_id,
    ADD COLUMN IF NOT EXISTS receipt_hint TEXT NULL AFTER receipt_read,
    ADD COLUMN IF NOT EXISTS receipt_dismissed_at DATETIME NULL AFTER receipt_hint,
    ADD COLUMN IF NOT EXISTS receipt_dismissed_by INT UNSIGNED NULL AFTER receipt_dismissed_at,
    ADD COLUMN IF NOT EXISTS receipt_dismiss_note VARCHAR(300) NULL AFTER receipt_dismissed_by;
CREATE INDEX IF NOT EXISTS documents_receipts ON documents (kind, receipt_read);

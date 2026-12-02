-- A contract or consent signed on the clinic's tablet (decisions/0332, phase 2 of the plan of 2026-11-13): beside the
-- SMS code, the signer draws their signature on the screen. `method` says which way a page was signed; a tablet
-- signature has no code and may come from a guardian with no mobile on file, so `signer_mobile` is empty then.
ALTER TABLE signature_requests ADD COLUMN IF NOT EXISTS method VARCHAR(8) NOT NULL DEFAULT 'sms' AFTER template;

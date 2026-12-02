-- How a consultation ends (decisions/0232, owner's ask 2026-11-03): «شروع درمان» (won), «درمان در آینده»
-- (deferred, back to follow-up on its return day, kept in next_follow_up_on) or «انصراف» (lost). Deferred and
-- lost carry a reason code from the clinic's list so they can be counted; the free text becomes a note.
ALTER TABLE leads CHANGE COLUMN lost_reason outcome_note VARCHAR(200) NULL;
ALTER TABLE leads ADD COLUMN outcome_reason VARCHAR(40) NULL AFTER outcome_note;
-- Reasons written by hand before this change are kept word for word as the note of «سایر».
UPDATE leads SET outcome_reason = 'other' WHERE status = 'lost';

-- A clinic's own reasons and the base reasons it hid (the document-kinds pattern, decisions/0064). Base
-- reasons live in the code (domain/crm/outcomeReasons.ts) and get a row only when a clinic hides one.
CREATE TABLE IF NOT EXISTS lead_reasons (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    outcome VARCHAR(10) NOT NULL,
    code VARCHAR(40) NOT NULL,
    label VARCHAR(80) NULL,
    hidden TINYINT(1) NOT NULL DEFAULT 0,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY lead_reasons_clinic_code (clinic_id, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- An external doctor who answered a letter and asked to hear from Ortho (phase 6.7, decisions/0092).
-- growth_contact: their name, mobile and specialty as they gave them, sealed JSON, kept only until it
--   reaches Ortho Core's CRM; growth_sent_at: when Core took it (then the contact is cleared).
ALTER TABLE letters
    ADD COLUMN growth_contact TEXT NULL AFTER close_reason,
    ADD COLUMN growth_sent_at DATETIME NULL AFTER growth_contact;

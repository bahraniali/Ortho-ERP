-- The request block of a letter (phase 6.2, decisions/0087): what the recipient is asked to do, as
-- actions of the referral catalogue (domain/letters/requests.ts) with their teeth, JSON
-- [{code, details}]. Part of the letter: written in the draft, locked with it once sent.
ALTER TABLE letters ADD COLUMN request JSON NULL AFTER attachments;

-- «دسترسی موقت پشتیبانی» (phase 11.8, decisions/0123): a staff row that works only until this time.
-- Null for everyone else. Sign-in ignores the row once it passes, so access ends without a job.
ALTER TABLE staff ADD COLUMN access_until DATETIME NULL AFTER is_active;

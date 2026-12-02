-- Notifications that wait for their day (phase 8.5, decisions/0105): a process's recall is written
-- when its stage is done and sent `days` later. Null = as soon as the limits let it go.
ALTER TABLE notifications ADD COLUMN not_before DATETIME NULL AFTER urgent;

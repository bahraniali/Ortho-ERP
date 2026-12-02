-- Notification priority (phase 8.3, decisions/0103).
-- notification_rules.urgent: the clinic marks an event «فوری»; its messages pass the clinic's quiet
--   hours and daily cap (policy notifications.limits).
-- notifications.urgent: copied from the rule when the row is written, so a later change of the rule
--   does not change what is already queued.
ALTER TABLE notification_rules ADD COLUMN urgent TINYINT(1) NOT NULL DEFAULT 0 AFTER param;
ALTER TABLE notifications ADD COLUMN urgent TINYINT(1) NOT NULL DEFAULT 0 AFTER status;

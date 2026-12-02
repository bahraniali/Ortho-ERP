-- The clinic's colours on screen (decisions/0284, owner's ask 2026-11-09): the main colour and the menu colour,
-- each with an optional night value, as JSON `{primary, sidebar, primary_dark, sidebar_dark}` of `#rrggbb` or null.
ALTER TABLE clinic_appearance ADD COLUMN IF NOT EXISTS theme JSON NULL AFTER stamps;

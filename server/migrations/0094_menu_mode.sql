-- clinics.menu_mode: `full` shows every screen in the menu, `simple` only the daily ones, for a small
-- practice (phase 11.11, decisions/0126). Display only: permissions, routes and automation are the same.
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS menu_mode VARCHAR(6) NOT NULL DEFAULT 'full';

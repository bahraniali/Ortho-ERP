-- The newest public edition the server has seen (decisions/0376): one row (id 1), written by the worker on a server
-- that takes no updates from Ortho Core (a self-hosted public install), read for the «نسخهٔ تازه» notice on «خانه».
-- Server-level like core_settings, so no clinic_id; never synced, handed over or backed up (it is re-read in hours).
CREATE TABLE IF NOT EXISTS public_update_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  latest_version VARCHAR(40) CHARACTER SET ascii NULL,
  notes_url VARCHAR(500) NULL,
  checked_at DATETIME(3) NOT NULL,
  last_error VARCHAR(300) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

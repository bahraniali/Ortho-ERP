-- When background work last ran, for /health (owner's scenario S9, decisions/0028).
-- Server-wide, not per clinic: one worker serves every clinic, so this table has no clinic_id.
CREATE TABLE IF NOT EXISTS system_heartbeats (
    name VARCHAR(40) NOT NULL PRIMARY KEY,
    beat_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

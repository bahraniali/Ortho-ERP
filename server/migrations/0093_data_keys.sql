-- Data keys for the sealed fields (decisions/0125): random AES keys, each wrapped with a key derived
-- from APP_KEY, so the key that seals new values can change without APP_KEY ever changing.
-- Server-wide, not per clinic: lib/crypto.ts holds one set of keys per process, like core_settings,
-- so this table has no clinic_id. Rows are never deleted: an old value stays readable with its key.
-- `active_from` is a few minutes after creation, so every process loads a key before any seals with it.
CREATE TABLE IF NOT EXISTS data_keys (
    id VARCHAR(16) NOT NULL PRIMARY KEY,
    wrapped VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL,
    active_from DATETIME NOT NULL,
    KEY data_keys_active (active_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

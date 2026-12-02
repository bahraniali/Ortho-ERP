-- What each backup destination holds (decisions/0342): the index that makes runs incremental and retention exact
-- without listing the destination. `dest_ref` is 'core' (Ortho Core's storage) or 'd<id>' (a backup_destinations row).

-- A snapshot written whole to one destination. Pruned ones keep their row (`pruned_at`) as history.
CREATE TABLE IF NOT EXISTS backup_snapshots (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    run_id INT UNSIGNED NOT NULL,
    dest_ref VARCHAR(16) NOT NULL,
    snapshot VARCHAR(40) NOT NULL,
    kind VARCHAR(10) NOT NULL DEFAULT 'full',
    manifest_sha256 CHAR(64) NOT NULL,
    bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL,
    verified_at TIMESTAMP NULL,
    pruned_at TIMESTAMP NULL,
    UNIQUE KEY backup_snapshots_one (clinic_id, dest_ref, snapshot),
    KEY backup_snapshots_live (clinic_id, dest_ref, pruned_at, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- An encrypted file object at a destination. A file exists from its upload until it is deleted, so the snapshots
-- that name it are one stretch of time: [first_ref_at, last_ref_at]. It is garbage once no kept snapshot falls in it.
CREATE TABLE IF NOT EXISTS backup_objects (
    clinic_id INT UNSIGNED NOT NULL,
    dest_ref VARCHAR(16) NOT NULL,
    object_id CHAR(64) NOT NULL,
    size BIGINT UNSIGNED NOT NULL,
    first_ref_at TIMESTAMP NOT NULL,
    last_ref_at TIMESTAMP NOT NULL,
    PRIMARY KEY (clinic_id, dest_ref, object_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The SHA-256 of each stored file's plain bytes, by its storage path (paths are written once, never reused), so a
-- nightly run does not download every file from Ortho Core again to learn it has nothing new.
CREATE TABLE IF NOT EXISTS backup_stored_files (
    clinic_id INT UNSIGNED NOT NULL,
    path VARCHAR(255) NOT NULL,
    sha256 CHAR(64) NOT NULL,
    size BIGINT UNSIGNED NOT NULL,
    mime VARCHAR(100) NULL,
    PRIMARY KEY (clinic_id, path)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

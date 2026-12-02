-- The desktop edition's deployment state (decisions/0357, 0358): which mode this server runs in, and the
-- one link to its peer that the sync streams fill in later.
-- `deployment` holds one row: the clinic mode (standalone|primary on a desktop, cloud|mirror on the cloud)
-- and a random server id that names this database to the shell and to its peer. Only pairing and
-- deactivation change the mode.
-- `sync_link` holds one row: this server's side of the primary-mirror link (peer address, the sealed shared
-- secret, the pairing code's hash while pairing).
-- `clinic_hosting` (multi-clinic cloud only): a clinic being handed over to, or already moved to, a desktop;
-- no row means the clinic is hosted here.
-- None of the three is copied by sync: each describes its own server.
CREATE TABLE IF NOT EXISTS deployment (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  mode VARCHAR(16) NOT NULL,
  server_id CHAR(32) CHARACTER SET ascii NOT NULL,
  changed_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_link (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  role VARCHAR(8) NOT NULL,
  link_id CHAR(32) CHARACTER SET ascii NULL,
  peer_url VARCHAR(255) NULL,
  secret_sealed TEXT NULL,
  pairing_code_hash CHAR(64) CHARACTER SET ascii NULL,
  pairing_expires_at DATETIME NULL,
  pairing_failures TINYINT UNSIGNED NOT NULL DEFAULT 0,
  state VARCHAR(10) NOT NULL,
  paired_at DATETIME NULL,
  last_error VARCHAR(500) NULL,
  updated_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clinic_hosting (
  clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,
  state VARCHAR(8) NOT NULL,
  handover_id CHAR(32) CHARACTER SET ascii NULL,
  handover_code_hash CHAR(64) CHARACTER SET ascii NULL,
  handover_expires_at DATETIME NULL,
  handover_secret_sealed TEXT NULL,
  desktop_key_sealed TEXT NULL,
  mirror_url VARCHAR(255) NULL,
  mirror_code_sealed TEXT NULL,
  moved_to_url VARCHAR(255) NULL,
  changed_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

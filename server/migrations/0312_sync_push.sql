-- Pushing the clinic server's changes to its cloud mirror (decisions/0362, docs/desktop/contract.md §6.4).
-- sync_state is one row on both sides: on the primary `pushed_through` is the last seq the mirror confirmed (the
-- checkpoint the sender resumes from, with its retry schedule); on the mirror `applied_through` is the last seq
-- applied, which is how a resent or out-of-order batch is recognised. sync_nonces keeps each signed call's nonce
-- for the 300-second window both ways (as smile_nonces, decisions/0038), so a captured call cannot be replayed.
-- Both tables are machinery of this one server and are never captured (contract §5).
CREATE TABLE IF NOT EXISTS sync_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  pushed_through BIGINT UNSIGNED NOT NULL DEFAULT 0,
  applied_through BIGINT UNSIGNED NOT NULL DEFAULT 0,
  last_change_at DATETIME(3) NULL,
  last_attempt_at DATETIME(3) NULL,
  last_success_at DATETIME(3) NULL,
  next_attempt_at DATETIME(3) NULL,
  failures INT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(500) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The one row exists from the start, so the sender and the receiver only ever update it (and the receiver can lock it).
INSERT IGNORE INTO sync_state (id) VALUES (1);

CREATE TABLE IF NOT EXISTS sync_nonces (
  nonce VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  seen_at DATETIME NOT NULL,
  KEY sync_nonces_seen (seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
